import { inflateRawSync } from "node:zlib";
import { zipSync } from "fflate";
import { readSheet } from "read-excel-file/node";

/**
 * Читання книги Excel в окремому потоці (workbook.worker.ts). Файл надходить від користувача, тому його розміри
 * перевіряються до того, як він потрапить до бібліотеки.
 *
 * Бібліотека будує всі рядки й стовпці до найдальшої клітинки: без меж файл на один кілобайт із заповненою клітинкою
 * XFD1048576 забирає всю пам'ять сервера.
 */
export const MAX_SHEET_ROWS = 20_000;
export const MAX_SHEET_COLUMNS = 200;
const MAX_UNPACKED = 40_000_000;

export type WorkbookCell = string | boolean | Date | null;
export type WorkbookProblem = "rows" | "columns" | "unpacked" | "unreadable";

export class WorkbookError extends Error {
  readonly problem: WorkbookProblem;
  constructor(problem: WorkbookProblem) {
    super(problem);
    this.problem = problem;
  }
}

/** Читає перший аркуш. Числа повертаються текстом: штрихкод із 14 цифр і ціна 0,1 не втрачають точності. */
export async function readWorkbook(data: Buffer): Promise<WorkbookCell[][]> {
  try {
    const files = unpack(data);
    for (const file of Object.values(files)) {
      const xml = file.toString("utf8");
      if (xml.includes("sheetData")) assertSheetSize(xml);
    }
    // Бібліотека отримує лише те, що вже розпаковано й перевірено, а не початковий архів.
    return await readSheet<string>(Buffer.from(zipSync(files, { level: 0 })), { parseNumber: numberText });
  } catch (error) {
    throw error instanceof WorkbookError ? error : new WorkbookError("unreadable");
  }
}

/** Excel записує 19,99 як 19.989999999999998. Найкоротший запис того самого числа збігається з тим, що видно в таблиці. */
function numberText(value: string): string {
  const number = Number(value);
  return Number.isSafeInteger(Math.trunc(number)) ? String(number) : value;
}

const END_OF_ARCHIVE = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const ARCHIVE_ENTRY = 0x02014b50;

/** Розпаковує потрібні для читання частини книги. Заявленим розмірам вірити не можна: zlib сам зупиняється на межі. */
function unpack(data: Buffer): Record<string, Buffer> {
  const end = data.lastIndexOf(END_OF_ARCHIVE);
  if (end < 0) throw new WorkbookError("unreadable");
  const files: Record<string, Buffer> = {};
  let left = MAX_UNPACKED;
  let entry = data.readUInt32LE(end + 16);
  for (let count = data.readUInt16LE(end + 10); count > 0; count--) {
    if (data.readUInt32LE(entry) !== ARCHIVE_ENTRY) throw new WorkbookError("unreadable");
    const stored = data.readUInt16LE(entry + 10) === 0;
    const size = data.readUInt32LE(entry + 20);
    const nameLength = data.readUInt16LE(entry + 28);
    const local = data.readUInt32LE(entry + 42);
    const name = data.toString("utf8", entry + 46, entry + 46 + nameLength);
    entry += 46 + nameLength + data.readUInt16LE(entry + 30) + data.readUInt16LE(entry + 32);
    if (!/\.xml(\.rels)?$/.test(name)) continue;

    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const packed = data.subarray(start, start + size);
    const file = stored ? packed : inflate(packed, left);
    left -= file.length;
    if (left < 0) throw new WorkbookError("unpacked");
    files[name] = file;
  }
  return files;
}

function inflate(packed: Buffer, limit: number): Buffer {
  try {
    return inflateRawSync(packed, { maxOutputLength: Math.max(1, limit) });
  } catch (error) {
    throw new WorkbookError(
      (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? "unpacked" : "unreadable",
    );
  }
}

const TAG = /<(?:[^\s<>/:]*:)?(row|c)(?=[\s/>])/g;
const ATTRIBUTE = /\s+(?:[^\s<>=/"'&:]*:)?([^\s<>=/"'&:]+)\s*=\s*(?:"([^"<&]*)"|'([^'<&]*)')/y;
const TAG_END = /\s*\/?>/y;

/**
 * Перевіряє адреси рядків і клітинок до того, як їх побачить бібліотека. Тег, записаний не так, як його пишуть Excel,
 * Google Таблиці чи LibreOffice, відхиляється: інакше незвичним записом можна було б сховати адресу від перевірки.
 */
function assertSheetSize(xml: string): void {
  let row = 0;
  let column = 0;
  for (const tag of xml.matchAll(TAG)) {
    const address = addressOf(xml, tag.index + tag[0].length);
    if (tag[1] === "row") {
      if (address !== undefined && !/^\d{1,9}$/.test(address)) throw new WorkbookError("unreadable");
      row = address === undefined ? row + 1 : Number(address);
      column = 0;
    } else if (address === undefined) {
      column += 1;
    } else {
      const [, letters, number] = /^([A-Z]{1,3})(\d{1,9})$/.exec(address) ?? [];
      if (!letters) throw new WorkbookError("unreadable");
      row = Number(number);
      column = [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
    }
    if (row > MAX_SHEET_ROWS) throw new WorkbookError("rows");
    if (column > MAX_SHEET_COLUMNS) throw new WorkbookError("columns");
  }
}

/** Значення атрибута r. Тег читається повністю, щоб адресу не можна було повторити чи записати кодами символів. */
function addressOf(xml: string, position: number): string | undefined {
  let address: string | undefined;
  for (;;) {
    ATTRIBUTE.lastIndex = position;
    const attribute = ATTRIBUTE.exec(xml);
    if (!attribute) break;
    position = ATTRIBUTE.lastIndex;
    if (attribute[1] !== "r") continue;
    if (address !== undefined) throw new WorkbookError("unreadable");
    address = attribute[2] ?? attribute[3];
  }
  TAG_END.lastIndex = position;
  if (!TAG_END.test(xml)) throw new WorkbookError("unreadable");
  return address;
}
