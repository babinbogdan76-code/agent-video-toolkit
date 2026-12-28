import "server-only";
import sharp from "sharp";
import { AppError, invalid } from "@/server/errors";
import { inTurn } from "@/server/heavy";

/**
 * Скільки пікселів приймаємо в кожному форматі. Розпакований AVIF займає в пам'яті близько 18 байтів на піксель, GIF
 * п'ять, решта декодується частинами. Фото з телефона на 48 мегапікселів у JPEG проходить.
 */
const MAX_PIXELS: Record<string, number> = {
  jpeg: 50_000_000,
  png: 50_000_000,
  webp: 50_000_000,
  gif: 25_000_000,
  heif: 16_000_000,
};

// Кожне фото обробляється один раз, тож пам'ятати попередні немає сенсу.
sharp.cache(false);
// Бібліотека вміє більше, ніж потрібно: SVG, PDF і TIFF від користувача їй краще не давати.
sharp.block({ operation: ["VipsForeignLoad"] });
sharp.unblock({
  operation: ["Jpeg", "Png", "Webp", "Nsgif", "Heif"].map((format) => `VipsForeignLoad${format}Buffer`),
});

export interface ProcessedImage {
  full: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
}

/**
 * Перекодовує фото у WebP двох розмірів. Оригінал не зберігається: разом із ним зникають геомітки й інші приховані
 * метадані, а файл, що лише прикидається зображенням, не пройде декодування.
 */
export function processImage(input: Uint8Array): Promise<ProcessedImage> {
  return inTurn(async () => {
    try {
      const image = sharp(input, { limitInputPixels: MAX_PIXELS.jpeg, failOn: "error" });
      const { format, width, height } = await image.metadata();
      const limit = MAX_PIXELS[format] ?? 0;
      if (limit === 0) throw new Error("unsupported");
      if (width * height > limit) {
        throw invalid(`Зображення завелике: до ${limit / 1_000_000} мегапікселів. Зменште його або збережіть як JPEG.`);
      }
      // Велике зображення декодується один раз, мініатюра робиться вже зі зменшеного.
      const { data, info } = await image
        .rotate()
        .resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
        .raw()
        .toBuffer({ resolveWithObject: true });
      const reduced = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
      const [full, thumb] = await Promise.all([
        reduced.clone().webp({ quality: 82 }).toBuffer(),
        reduced.clone().resize(320, 320, { fit: "cover" }).webp({ quality: 78 }).toBuffer(),
      ]);
      return { full, thumb, width: info.width, height: info.height };
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw invalid("Не вдалося прочитати зображення. Підходять JPEG, PNG, WebP та AVIF.");
    }
  });
}
