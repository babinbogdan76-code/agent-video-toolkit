import "server-only";
import Papa from "papaparse";
import { formatNumber } from "@/lib/format";
import { invalid } from "@/server/errors";
import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS, type WorkbookCell } from "./workbook";
import { readWorkbookInThread } from "./workbook-reader";

export const IMPORT_MAX_BYTES = 5_000_000;
export const IMPORT_MAX_ROWS = 5_000;
const MAX_COLUMNS = 60;
const MAX_CELL = 5_000;
/** Однаковий текст у файлі Excel записаний один раз, а в таблиці повторюється в тисячах клітинок. */
const MAX_TEXT = 20_000_000;

export interface ParsedTable {
  columns: string[];
  rows: string[][];
}

/** Визначає формат за вмістом, а не за назвою файлу, і повертає рядки таблиці текстом. */
export async function parseTable(file: Uint8Array): Promise<ParsedTable> {
  if (file.byteLength === 0) throw invalid("Файл порожній.");
  const data = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  let table: string[][];
  if (data.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) {
    throw invalid(
      "Старий формат .xls і файли Excel із паролем не підтримуються. Збережіть таблицю як .xlsx або .csv без пароля.",
    );
  } else if (data.subarray(0, 2).toString("latin1") === "PK") {
    table = await parseXlsx(data);
  } else {
    table = parseCsv(data);
  }

  const start = table.findIndex((row) => row.filter((cell) => cell !== "").length > 0);
  if (start < 0) throw invalid("У файлі немає даних.");
  const width = Math.min(
    MAX_COLUMNS,
    table.reduce((widest, row) => Math.max(widest, row.length), 0),
  );
  const columns = Array.from(
    { length: width },
    (_, index) => table[start]?.[index]?.slice(0, 120) || `Стовпець ${index + 1}`,
  );
  const rows = table.slice(start + 1).filter((row) => row.some((cell) => cell !== ""));
  if (rows.length === 0) throw invalid("У файлі лише заголовок, рядків із товарами немає.");
  if (rows.length > IMPORT_MAX_ROWS) {
    throw invalid(`У файлі ${formatNumber(rows.length)} рядків. ${SPLIT_FILE}`);
  }
  let left = MAX_TEXT;
  const cells = rows.map((row) =>
    Array.from({ length: width }, (_, index) => {
      const cell = (row[index] ?? "").slice(0, MAX_CELL);
      left -= cell.length;
      if (left < 0) throw invalid("У файлі забагато тексту. Розділіть його на частини.");
      return cell;
    }),
  );
  return { columns, rows: cells };
}

const SPLIT_FILE = `За один раз можна завантажити до ${formatNumber(IMPORT_MAX_ROWS)}: розділіть файл на частини.`;

/** UTF-8, UTF-16 або Windows-1251: у такому кодуванні CSV зберігає український Excel. */
export function decodeText(data: Buffer): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("windows-1251").decode(data);
  }
}

function parseCsv(data: Buffer): string[][] {
  const text = decodeText(data);
  if (text.includes("\u0000")) throw invalid("Це не таблиця. Підходять файли .csv та .xlsx.");
  const result = Papa.parse<string[]>(text, {
    delimitersToGuess: [";", ",", "\t", "|"],
    skipEmptyLines: "greedy",
    preview: MAX_SHEET_ROWS + 1,
  });
  if (result.meta.truncated) throw invalid(`${tooManyRows} ${SPLIT_FILE}`);
  const broken = result.errors.find((error) => error.type === "Quotes");
  if (broken) throw invalid(`Файл пошкоджено: незакриті лапки в рядку ${(broken.row ?? 0) + 1}.`);
  return result.data.map((row) => row.map((cell) => cell.trim()));
}

const tooManyRows = `У файлі понад ${formatNumber(MAX_SHEET_ROWS)} рядків.`;

const WORKBOOK_PROBLEMS = {
  rows: `${tooManyRows} Якщо товарів насправді менше, видаліть порожні рядки під таблицею.`,
  columns: `У таблиці більше ніж ${MAX_SHEET_COLUMNS} стовпців. Видаліть зайві стовпці праворуч.`,
  unpacked: "Файл завеликий після розпакування. Залиште в ньому лише аркуш із товарами.",
  unreadable: "Не вдалося прочитати файл Excel. Збережіть його ще раз як .xlsx або .csv.",
  slow: "Файл читається надто довго. Залиште в ньому лише аркуш із товарами або збережіть його як .csv.",
};

async function parseXlsx(data: Buffer): Promise<string[][]> {
  const answer = await readWorkbookInThread(data);
  if ("problem" in answer) throw invalid(WORKBOOK_PROBLEMS[answer.problem]);
  return answer.rows.map((row) => row.map(cellText));
}

function cellText(value: WorkbookCell): string {
  if (value === null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "boolean") return value ? "так" : "ні";
  return value.trim();
}
