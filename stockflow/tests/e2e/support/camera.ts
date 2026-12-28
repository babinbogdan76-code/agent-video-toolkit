import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const LEFT = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
const invert = (bits: string): string => bits.replace(/./g, (bit) => (bit === "1" ? "0" : "1"));
const reverse = (bits: string): string => [...bits].reverse().join("");

/** Смуги EAN-13: 95 модулів, 1 означає чорний. */
function bars(code: string): string {
  const digits = [...code].map(Number);
  const left = digits
    .slice(1, 7)
    .map((digit, index) => (PARITY[digits[0]!]![index] === "L" ? LEFT[digit]! : reverse(invert(LEFT[digit]!))));
  const right = digits.slice(7).map((digit) => invert(LEFT[digit]!));
  return `101${left.join("")}01010${right.join("")}101`;
}

/** Відео для штучної камери Chromium: штрихкод на світлому тлі, ніби його тримають перед телефоном. */
export function barcodeVideo(code: string): string {
  const width = 640;
  const height = 480;
  const luma = Buffer.alloc(width * height, 225);
  const modules = bars(code);
  const scale = 3;
  const start = Math.floor((width - modules.length * scale) / 2);
  for (let y = 160; y < 320; y++) {
    for (let index = 0; index < modules.length; index++)
      if (modules[index] === "1")
        luma.fill(20, y * width + start + index * scale, y * width + start + (index + 1) * scale);
  }
  const frame = Buffer.concat([Buffer.from("FRAME\n"), luma, Buffer.alloc((width * height) / 2, 128)]);
  const folder = join(process.cwd(), "test-results", ".camera");
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${code}-${process.pid}.y4m`);
  writeFileSync(
    file,
    Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]),
  );
  return file;
}
