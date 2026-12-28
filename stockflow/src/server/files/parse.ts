import "server-only";
import Papa from "papaparse";
import { InvalidSpreadsheetError, readSheet } from "read-excel-file/node";
import { formatNumber } from "@/lib/format";
import { AppError, invalid } from "@/server/errors";

export const IMPORT_MAX_BYTES = 5_000_000;
export const IMPORT_MAX_ROWS = 5_000;
const MAX_COLUMNS = 60;
const MAX_CELL = 5_000;
/** Розпакований XLSX більший за це не читається: захист від архівів, які розгортаються на гігабайти. */
const MAX_UNPACKED = 120_000_000;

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
    throw invalid("Старий формат .xls не підтримується. Збережіть файл як .xlsx або .csv.");
  } else if (data.subarray(0, 2).toString("latin1") === "PK") {
    table = await parseXlsx(data);
  } else {
    table = parseCsv(data);
  }

  const start = table.findIndex((row) => row.filter((cell) => cell !== "").length > 0);
  if (start < 0) throw invalid("У файлі немає даних.");
  const width = Math.min(MAX_COLUMNS, Math.max(...table.slice(start, start + 200).map((row) => row.length)));
  const columns = Array.from({ length: width }, (_, index) => table[start]?.[index]?.slice(0, 120) || `Стовпець ${index + 1}`);
  const rows = table.slice(start + 1).filter((row) => row.some((cell) => cell !== ""));
  if (rows.length === 0) throw invalid("У файлі лише заголовок, рядків із товарами немає.");
  if (rows.length > IMPORT_MAX_ROWS) {
    throw invalid(`У файлі ${formatNumber(rows.length)} рядків. За один раз можна завантажити до ${formatNumber(IMPORT_MAX_ROWS)}: розділіть файл на частини.`);
  }
  return { columns, rows: rows.map((row) => Array.from({ length: width }, (_, index) => (row[index] ?? "").slice(0, MAX_CELL))) };
}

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
  const result = Papa.parse<string[]>(text, { delimitersToGuess: [";", ",", "\t", "|"], skipEmptyLines: "greedy" });
  const broken = result.errors.find((error) => error.type === "Quotes");
  if (broken) throw invalid(`Файл пошкоджено: незакриті лапки в рядку ${(broken.row ?? 0) + 1}.`);
  return result.data.map((row) => row.map((cell) => cell.trim()));
}

async function parseXlsx(data: Buffer): Promise<string[][]> {
  if (unpackedSize(data) > MAX_UNPACKED) throw invalid("Файл завеликий після розпакування.");
  try {
    // Числа читаються текстом: штрихкод із 14 цифр і ціна 0,1 не втрачають точності.
    const rows = await readSheet<string>(data, { parseNumber: (value) => value });
    return rows.map((row) => row.map(cellText));
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof InvalidSpreadsheetError || error instanceof Error) throw invalid("Не вдалося прочитати файл Excel. Збережіть його ще раз як .xlsx або .csv.");
    throw error;
  }
}

function cellText(value: string | boolean | Date | null): string {
  if (value === null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "boolean") return value ? "так" : "ні";
  return value.trim();
}

/** Сума розпакованих розмірів із центрального каталогу ZIP. */
function unpackedSize(data: Buffer): number {
  let total = 0;
  let offset = data.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  while (offset >= 0 && offset + 46 <= data.length && data.readUInt32LE(offset) === 0x02014b50) {
    total += data.readUInt32LE(offset + 24);
    offset += 46 + data.readUInt16LE(offset + 28) + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
  }
  return total;
}
