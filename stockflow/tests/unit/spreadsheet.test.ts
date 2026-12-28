import { strToU8, zipSync } from "fflate";
import writeExcelFile from "write-excel-file/node";
import { describe, expect, it } from "vitest";
import { parseTable } from "@/server/files/parse";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** Книга Excel з довільним вмістом аркуша, зокрема таким, якого жодна програма не створить. */
function workbook(rows: string, extra: Record<string, string> = {}): Uint8Array {
  const files = {
    "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    "xl/workbook.xml": `${XML}<workbook ${MAIN} xmlns:r="${RELATIONSHIPS}"><sheets><sheet name="Товари" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONSHIPS}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `${XML}<worksheet ${MAIN} xmlns:x="urn:x"><sheetData>${rows}</sheetData></worksheet>`,
    ...extra,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
}
const cell = (address: string, text = "x"): string => `<c r="${address}" t="inlineStr"><is><t>${text}</t></is></c>`;
const header = `<row r="1">${cell("A1", "Назва")}${cell("B1", "Ціна")}</row>`;
const messageOf = (file: Uint8Array): Promise<string> =>
  parseTable(file).then(
    () => "прочитано",
    (error: Error) => error.message,
  );

describe("читання таблиць", () => {
  it("числа, дати й логічні значення з Excel стають текстом без втрати точності", async () => {
    const bytes = await writeExcelFile([
      [{ value: "Назва" }, { value: "Ціна" }, { value: "Дата" }, { value: "Активний" }],
      [
        { value: " Кава " },
        { value: 0.1 },
        { value: new Date(Date.UTC(2026, 11, 28)), format: "dd.mm.yyyy" },
        { value: true },
      ],
      [null, null, null, null],
      [{ value: "Чай" }, { value: 48200000000017 }, null, { value: false }],
    ]).toBuffer();
    expect(await parseTable(bytes)).toEqual({
      columns: ["Назва", "Ціна", "Дата", "Активний"],
      rows: [
        ["Кава", "0.1", "2026-12-28", "так"],
        ["Чай", "48200000000017", "", "ні"],
      ],
    });
  });

  it("числа виглядають так, як їх видно в Excel", async () => {
    const numbers = ["19.989999999999998", "0.10000000000000001", "4.8200000000170002E+12", "48200000000000000171"];
    const file = workbook(
      numbers.map((value, index) => `<row r="${index + 1}"><c r="A${index + 1}"><v>${value}</v></c></row>`).join(""),
    );
    expect(await parseTable(file)).toEqual({
      columns: ["19.99"],
      rows: [["0.1"], ["4820000000017"], ["48200000000000000171"]],
    });
  });

  it("клітинка в кінці аркуша не забирає пам'ять сервера", async () => {
    expect(await messageOf(workbook(`${header}<row r="1048576">${cell("XFD1048576")}</row>`))).toMatch(
      /^У файлі понад 20.000 рядків/,
    );
    expect(await messageOf(workbook(`${header}<row>${cell("A1048576")}</row>`))).toMatch(
      /^У файлі понад 20.000 рядків/,
    );
    expect(await messageOf(workbook(`${header}<row r="2">${cell("XFD2")}</row>`))).toMatch(/більше ніж 200 стовпців/);
    expect(await messageOf(workbook(`${header}<row r="2">${"<c><v>1</v></c>".repeat(201)}</row>`))).toMatch(
      /більше ніж 200 стовпців/,
    );
    expect(await messageOf(workbook(header + "<row></row>".repeat(20_001)))).toMatch(/^У файлі понад 20.000 рядків/);
    expect(await parseTable(workbook(`${header}<row r="20000">${cell("A20000", "Останній")}</row>`))).toMatchObject({
      rows: [["Останній", ""]],
    });
  });

  it.each([
    ["повтореним атрибутом", '<row r="999999999" r="2">'],
    ["атрибутом із префіксом", '<row x:r="999999999" r="2">'],
    ["кодами символів", '<row r="&#57;99999999">'],
    ["знаком > у значенні", '<row spans=">" r="999999999">'],
    ["одинарними лапками", "<row r='999999999'>"],
    ["без пробілу", '<row spans="1:2"r="999999999">'],
    ["префіксом тегу", '<x:row r="999999999">'],
    ["переносом рядка", '<row\n\tr\n=\n"999999999">'],
    ["коментарем", '<!--><row r="999999999"><!-- -->'],
    ["інструкцією", '<?x "?><row r="999999999">'],
    ["лапками в тексті", '<x>"</x><row r="999999999">'],
  ])("адресу не сховати %s", async (_, row) => {
    const closing = row.startsWith("<x:") ? "</x:row>" : "</row>";
    expect(await messageOf(workbook(`${header}${row}${cell("A2")}${closing}`))).toMatch(
      /^(У файлі понад|Не вдалося прочитати файл Excel)/,
    );
  });

  it("архів, який розгортається на десятки мегабайтів, відхиляється, навіть коли применшує розмір", async () => {
    const honest = workbook(header + " ".repeat(45_000_000));
    expect(honest.length).toBeLessThan(100_000);
    expect(await messageOf(honest)).toMatch(/^Файл завеликий після розпакування/);
    const lying = Buffer.from(honest);
    for (const [signature, offset] of [
      [0x04034b50, 22],
      [0x02014b50, 24],
    ] as const) {
      for (let i = 0; i + 30 < lying.length; i++)
        if (lying.readUInt32LE(i) === signature) lying.writeUInt32LE(1000, i + offset);
    }
    expect(await messageOf(lying)).toMatch(/^Файл завеликий після розпакування/);
  });

  it("мільйони стилів чи атрибутів відхиляються до того, як займуть пам'ять", async () => {
    const styles = (content: string): Record<string, string> => ({
      "xl/styles.xml": `${XML}<styleSheet ${MAIN}><cellXfs>${content}</cellXfs></styleSheet>`,
    });
    expect(await messageOf(workbook(header, styles("<xf/>".repeat(3_000_000))))).toMatch(
      /^Файл завеликий після розпакування/,
    );
    const attributes = Array.from({ length: 101 }, (_, index) => `a${index}="1"`).join(" ");
    expect(await messageOf(workbook(header, styles(`<xf ${attributes}/>`)))).toMatch(
      /^Не вдалося прочитати файл Excel/,
    );
    expect(await messageOf(workbook(header + `<row>${"<c/>".repeat(100)}</row>`.repeat(16_000)))).toMatch(
      /^Файл завеликий після розпакування/,
    );
  });

  it("зведені таблиці, діаграми й коментарі не заважають прочитати аркуш", async () => {
    const file = workbook(
      `${header}<!-- <row r="999999999"> --><row r="2">${cell("A2", "<![CDATA[<row r='9'>]]>")}</row>`,
      {
        "xl/pivotCache/pivotCacheRecords1.xml": `<r>${'<x v="1"/>'.repeat(5_000_000)}</r>`,
        "xl/drawings/drawing1.xml": "<xdr:row>".repeat(500_000),
      },
    );
    expect(await parseTable(file)).toEqual({ columns: ["Назва", "Ціна"], rows: [["<row r='9'>", ""]] });
  });

  it("спільний текст, повторений у всіх клітинках, не розростається на гігабайти", async () => {
    const row = Array.from({ length: 50 }, () => '<c t="s"><v>0</v></c>').join("");
    const file = workbook(`<row>${row}</row>`.repeat(5_000), {
      "xl/sharedStrings.xml": `${XML}<sst ${MAIN}><si><t>${"я".repeat(5_000)}</t></si></sst>`,
    });
    expect(await messageOf(file)).toBe("У файлі забагато тексту. Розділіть його на частини.");
  });

  it("CSV: завеликий файл не обрізається мовчки", async () => {
    const csv = (rows: string[]): Uint8Array => strToU8(["Назва;Ціна", ...rows].join("\n"));
    expect((await parseTable(csv(Array.from({ length: 5_000 }, (_, i) => `Товар ${i};1`)))).rows).toHaveLength(5_000);
    expect(await messageOf(csv(Array.from({ length: 5_001 }, (_, i) => `Товар ${i};1`)))).toMatch(
      /^У файлі 5.001 рядків/,
    );
    // Порожні рядки теж займають місце: товар після них не можна загубити.
    expect(await messageOf(csv([...Array.from({ length: 25_000 }, () => ""), "Останній;1"]))).toMatch(
      /^У файлі понад 20.000 рядків/,
    );
  });

  it("пошкоджений архів і файл із паролем: зрозуміле пояснення", async () => {
    const file = workbook(header);
    expect(await messageOf(file.subarray(0, file.length - 40))).toMatch(/^Не вдалося прочитати файл Excel/);
    expect(await messageOf(new Uint8Array([0x50, 0x4b, 5, 6]))).toMatch(/^Не вдалося прочитати файл Excel/);
    expect(await messageOf(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).toMatch(/із паролем/);
  });
});
