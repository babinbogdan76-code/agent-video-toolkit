/**
 * Друкує книгу Excel, яка стиснутою займає близько 60 КБ, а розпакованою 40 МБ: мільйони порожніх стилів. Колись такий
 * файл забирав усю пам'ять контейнера і зупиняв застосунок, тому scripts/check-image.sh завантажує його в готовий образ.
 * Користується лише можливостями Node.js, бо виконується всередині образу.
 */
import { crc32, deflateRawSync } from "node:zlib";

const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageRelationships = "http://schemas.openxmlformats.org/package/2006/relationships";
const parts = {
  "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
  "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${relationships}"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${packageRelationships}"><Relationship Id="rId1" Type="${relationships}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${relationships}/styles" Target="styles.xml"/></Relationships>`,
  "xl/worksheets/sheet1.xml": `<worksheet xmlns="${main}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`,
  "xl/styles.xml": `<styleSheet xmlns="${main}"><cellXfs>${"<xf/>".repeat(7_900_000)}</cellXfs></styleSheet>`,
};

const files = [];
const directory = [];
let offset = 0;
for (const [name, text] of Object.entries(parts)) {
  const content = Buffer.from(text);
  const packed = deflateRawSync(content, { level: 9 });
  const header = Buffer.alloc(26);
  header.writeUInt16LE(20, 0);
  header.writeUInt16LE(8, 4);
  header.writeUInt32LE(crc32(content), 10);
  header.writeUInt32LE(packed.length, 14);
  header.writeUInt32LE(content.length, 18);
  header.writeUInt16LE(name.length, 22);
  const local = Buffer.concat([Buffer.from("PK\x03\x04"), header, Buffer.from(name), packed]);
  const tail = Buffer.alloc(14);
  tail.writeUInt32LE(offset, 10);
  directory.push(Buffer.concat([Buffer.from("PK\x01\x02"), Buffer.from([20, 0]), header, tail, Buffer.from(name)]));
  files.push(local);
  offset += local.length;
}
const index = Buffer.concat(directory);
const end = Buffer.alloc(18);
end.writeUInt16LE(files.length, 4);
end.writeUInt16LE(files.length, 6);
end.writeUInt32LE(index.length, 8);
end.writeUInt32LE(offset, 12);
process.stdout.write(Buffer.concat([...files, index, Buffer.from("PK\x05\x06"), end]));
