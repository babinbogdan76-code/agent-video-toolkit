// Створює іконки застосунку з одного малюнка: npm run icons
import { writeFile } from "node:fs/promises";
import sharp from "sharp";

const boxes = `<g fill="#14171c"><rect x="184" y="122" width="220" height="76" rx="16"/><rect x="146" y="218" width="220" height="76" rx="16"/><rect x="108" y="314" width="220" height="76" rx="16"/></g>`;
const svg = (background, art = boxes) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${background}${art}</svg>`;
const rounded = svg(`<rect width="512" height="512" rx="116" fill="#ffd021"/>`);
const square = svg(`<rect width="512" height="512" fill="#ffd021"/>`);
// Android обрізає іконку колом: малюнок зменшено, щоб він лишився в безпечній зоні.
const maskable = svg(
  `<rect width="512" height="512" fill="#ffd021"/>`,
  `<g transform="translate(51.2 51.2) scale(.8)">${boxes}</g>`,
);

const png = (source, size, name) =>
  sharp(Buffer.from(source), { density: 300 })
    .resize(size, size)
    .png({ compressionLevel: 9, palette: true })
    .toFile(`public/icons/${name}`);
await writeFile("public/icons/icon.svg", rounded);
await Promise.all([
  png(rounded, 192, "icon-192.png"),
  png(rounded, 512, "icon-512.png"),
  png(maskable, 512, "icon-maskable-512.png"),
  // iPhone заокруглює сам і не підтримує прозорість.
  png(square, 180, "apple-touch-icon.png"),
]);
