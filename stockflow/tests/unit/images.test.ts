import sharp, { type Sharp } from "sharp";
import { describe, expect, it } from "vitest";
import { processImage } from "@/server/storage/images";

/** Ліва половина червона, права синя. */
const halves = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#c81e1e" } }).composite([
    {
      input: { create: { width: width / 2, height, channels: 3, background: "#1e3cc8" } },
      left: width / 2,
      top: 0,
    },
  ]);
const pixel = async (image: Buffer, left: number, top: number): Promise<number[]> => [
  ...(await sharp(image).ensureAlpha().extract({ left, top, width: 1, height: 1 }).raw().toBuffer()),
];
const isRed = ([r = 0, , b = 0]: number[]): boolean => r > 150 && b < 80;
const isBlue = ([r = 0, , b = 0]: number[]): boolean => b > 150 && r < 80;
const messageOf = (image: Uint8Array): Promise<string> =>
  processImage(image).then(
    () => "оброблено",
    (error: Error) => error.message,
  );

describe("обробка фото", () => {
  it("фото з телефона повертається, зменшується і втрачає приховані метадані", async () => {
    const photo = await halves(3000, 2000)
      .withExif({ IFD3: { GPSLatitude: "50/1 27/1 0/1", GPSLatitudeRef: "N" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const { full, thumb, width, height } = await processImage(photo);
    expect([width, height]).toEqual([853, 1280]);
    const metadata = await sharp(full).metadata();
    expect(metadata).toMatchObject({ format: "webp", width: 853, height: 1280 });
    expect(metadata.exif).toBeUndefined();
    expect(metadata.orientation).toBeUndefined();
    expect(await sharp(thumb).metadata()).toMatchObject({ format: "webp", width: 320, height: 320 });
    // Після повороту на чверть ліва половина стає верхньою.
    for (const [image, side] of [
      [full, 853],
      [thumb, 320],
    ] as const) {
      const { height: bottom = 0 } = await sharp(image).metadata();
      expect(isRed(await pixel(image, Math.floor(side / 2), 10))).toBe(true);
      expect(isBlue(await pixel(image, Math.floor(side / 2), bottom - 10))).toBe(true);
    }
  });

  it.each([
    ["відтінки сірого", (image: Sharp) => image.greyscale().jpeg()],
    ["CMYK", (image: Sharp) => image.toColourspace("cmyk").jpeg()],
    ["16 біт", (image: Sharp) => image.toColourspace("rgb16").png()],
    ["палітра", (image: Sharp) => image.png({ palette: true })],
    ["WebP", (image: Sharp) => image.webp()],
    ["AVIF", (image: Sharp) => image.avif({ effort: 0 })],
    ["GIF", (image: Sharp) => image.gif()],
  ])("приймає: %s", async (_, encode) => {
    const { full, width, height } = await processImage(await encode(halves(200, 100)).toBuffer());
    expect([width, height]).toEqual([200, 100]);
    const [left, right] = [await pixel(full, 20, 50), await pixel(full, 180, 50)];
    expect(left).not.toEqual(right);
  });

  it("кольори фото з профілем iPhone збігаються з тим, що видно на екрані", async () => {
    const photo = await halves(400, 200).withIccProfile("p3").jpeg({ quality: 100 }).toBuffer();
    const { full } = await processImage(photo);
    const expected = await pixel(await sharp(photo).png().toBuffer(), 50, 100);
    const actual = await pixel(full, 50, 100);
    actual.forEach((channel, index) => expect(Math.abs(channel - expected[index]!)).toBeLessThan(8));
  });

  it("прозорість зберігається", async () => {
    const logo = await sharp({
      create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    expect((await pixel((await processImage(logo)).full, 50, 50))[3]).toBe(0);
  });

  it("завелике зображення відхиляється за заголовком, без розпакування", async () => {
    const gif = await sharp({ create: { width: 5_100, height: 5_100, channels: 3, background: "#888" } })
      .gif()
      .toBuffer();
    expect(await messageOf(gif)).toBe("Зображення завелике: до 25 мегапікселів. Зменште його або збережіть як JPEG.");
  });

  it("файл іншого типу відхиляється, навіть якщо бібліотека вміє його читати", async () => {
    const refusal = "Не вдалося прочитати зображення. Підходять JPEG, PNG, WebP та AVIF.";
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
    );
    const tiff = await halves(20, 10).tiff().toBuffer();
    const cut = (await halves(2000, 1000).jpeg().toBuffer()).subarray(0, 9_000);
    for (const file of [svg, tiff, cut, Buffer.from("<html>"), Buffer.alloc(0)])
      expect(await messageOf(file)).toBe(refusal);
  });

  it("обробляє по одному, а довгу чергу не накопичує", async () => {
    const photo = await halves(1500, 1000).jpeg().toBuffer();
    const results = await Promise.all(Array.from({ length: 14 }, () => messageOf(photo)));
    expect(results.filter((result) => result === "оброблено")).toHaveLength(10);
    expect(results.at(-1)).toBe("Зараз обробляються інші файли. Спробуйте за хвилину.");
    expect(await messageOf(photo)).toBe("оброблено");
  });
});
