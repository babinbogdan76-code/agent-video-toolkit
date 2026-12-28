import { inflateRawSync } from "node:zlib";
import { zipSync } from "fflate";
import { readSheet } from "read-excel-file/node";

/**
 * Читання книги Excel в окремому потоці (workbook.worker.ts). Файл надходить від користувача, тому його вміст
 * перевіряється до того, як потрапить до бібліотеки. Обмежити лише пам'ять потоку не можна: коли її бракує раптово,
 * Node.js зупиняє весь застосунок, а не потік. Тому межі стоять на всьому, що бібліотека тримає в пам'яті:
 *
 * - рядки й стовпці: вона будує таблицю до найдальшої клітинки, навіть якщо це XFD1048576;
 * - теги: порожній стиль займає у файлі 5 байтів, а в пам'яті майже сто;
 * - атрибути одного тегу: на мільйоні їх розбір триває пів хвилини;
 * - текст: у книзі він записаний один раз, а в таблиці повторюється в кожній клітинці.
 *
 * Таблиця на 5 000 рядків і 60 стовпців, де в кожній клітинці формула, вкладається в ці межі.
 */
export const MAX_SHEET_ROWS = 20_000;
export const MAX_SHEET_COLUMNS = 200;
export const MAX_COLUMNS = 60;
export const MAX_CELL = 5_000;
const MAX_TEXT = 20_000_000;
const MAX_UNPACKED = 40_000_000;
/** Теги рядків, клітинок і їхнього тексту. Від кожного в пам'яті лишається щонайбільше одне значення. */
const TABLE_TAGS = new Set(["row", "c", "v", "f", "is", "t", "si", "r"]);
const MAX_TABLE_TAGS = 1_500_000;
const MAX_OTHER_TAGS = 400_000;

export type WorkbookProblem = "rows" | "columns" | "unpacked" | "text" | "unreadable";

export class WorkbookError extends Error {
  readonly problem: WorkbookProblem;
  constructor(problem: WorkbookProblem) {
    super(problem);
    this.problem = problem;
  }
}

/** Читає перший аркуш і повертає його текстом: штрихкод із 14 цифр і ціна 0,1 не втрачають точності. */
export async function readWorkbook(data: Buffer): Promise<string[][]> {
  try {
    const sheet = await readSheet<string>(inspected(data), { parseNumber: numberText });
    let left = MAX_TEXT;
    return sheet.map((row) =>
      row.slice(0, MAX_COLUMNS).map((cell) => {
        const text = cellText(cell).slice(0, MAX_CELL);
        left -= text.length;
        if (left < 0) throw new WorkbookError("text");
        return text;
      }),
    );
  } catch (error) {
    throw error instanceof WorkbookError ? error : new WorkbookError("unreadable");
  }
}

/** Бібліотека отримує лише те, що вже розпаковано й перевірено, а не початковий архів. */
function inspected(data: Buffer): Buffer {
  const files = unpack(data);
  const left = { table: MAX_TABLE_TAGS, other: MAX_OTHER_TAGS };
  for (const file of Object.values(files)) inspect(file.toString("utf8"), left);
  const archive = zipSync(files, { level: 0 });
  return Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
}

function cellText(value: string | boolean | Date | null): string {
  if (value === null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "boolean") return value ? "так" : "ні";
  return value.trim();
}

/** Excel записує 19,99 як 19.989999999999998. Найкоротший запис того самого числа збігається з тим, що видно в таблиці. */
function numberText(value: string): string {
  const number = Number(value);
  return Number.isSafeInteger(Math.trunc(number)) ? String(number) : value;
}

const END_OF_ARCHIVE = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const ARCHIVE_ENTRY = 0x02014b50;
/** Частини, яких читання таблиці не потребує: діаграми, фото, зведені таблиці бувають більшими за сам аркуш. */
const UNUSED_PART =
  /^(?:docProps|customXml|xl\/(?:theme|drawings|diagrams|charts|pivotCache|pivotTables|externalLinks|tables|queryTables|threadedComments|persons|richData|ctrlProps|activeX|slicers|slicerCaches|worksheets\/_rels))\/|^xl\/(?:calcChain|connections|comments\d*)\.xml$/;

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
    if (!/\.xml(\.rels)?$/.test(name) || UNUSED_PART.test(name)) continue;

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

/** Назва тегу без префікса простору імен. */
const TAG_NAME = /<(?:[^\s<>/:"'=]*:)?([^\s<>/:"'=]*)/y;
/** Решта тегу. Більше ста атрибутів не має жоден справжній. */
const TAG_REST = /[^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*){0,100}>/y;
const ATTRIBUTE = /\s+(?:[^\s<>=/"'&:]*:)?([^\s<>=/"'&:]+)\s*=\s*(?:"([^"<&]*)"|'([^'<&]*)')/y;
const TAG_END = /\s*\/?>/y;
/** Те, що тегом не є. Кінець шукаємо так само, як бібліотека, інакше тег можна було б сховати від перевірки. */
const SECTIONS = [
  ["<!--", "-->"],
  ["<![CDATA[", "]]>"],
  ["<?", "?>"],
  ["</", ">"],
] as const;

/**
 * Рахує теги і перевіряє адреси рядків та клітинок до того, як їх побачить бібліотека. Тег, записаний не так, як його
 * пишуть Excel, Google Таблиці чи LibreOffice, відхиляється: інакше незвичним записом можна було б обійти перевірку.
 */
function inspect(xml: string, left: { table: number; other: number }): void {
  const isSheet = xml.includes("sheetData");
  let row = 0;
  let column = 0;
  for (let at = xml.indexOf("<"); at >= 0; at = xml.indexOf("<", at)) {
    const section = SECTIONS.find(([open]) => xml.startsWith(open, at));
    if (section) {
      const end = xml.indexOf(section[1], at);
      if (end < 0) throw new WorkbookError("unreadable");
      at = end + section[1].length;
      continue;
    }
    TAG_NAME.lastIndex = at;
    const name = TAG_NAME.exec(xml)![1]!;
    const attributes = TAG_NAME.lastIndex;
    TAG_REST.lastIndex = attributes;
    if (!TAG_REST.test(xml)) throw new WorkbookError("unreadable");
    at = TAG_REST.lastIndex;
    if ((TABLE_TAGS.has(name) ? --left.table : --left.other) < 0) throw new WorkbookError("unpacked");
    if (!isSheet || (name !== "row" && name !== "c")) continue;

    const address = addressOf(xml, attributes);
    if (name === "row") {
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
