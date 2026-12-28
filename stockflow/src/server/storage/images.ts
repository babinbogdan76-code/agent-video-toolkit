import "server-only";
import sharp from "sharp";
import { AppError } from "@/server/errors";

export const IMAGE_MAX_BYTES = 12_000_000;
const MAX_PIXELS = 50_000_000;

export interface ProcessedImage {
  full: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
}

/**
 * Перекодовує фото у WebP двох розмірів. Оригінал не зберігається: разом із ним зникають геомітки й інші
 * метадані, а файл, що лише прикидається зображенням, не пройде декодування.
 */
export async function processImage(input: Uint8Array): Promise<ProcessedImage> {
  try {
    const image = sharp(input, { limitInputPixels: MAX_PIXELS, failOn: "error" });
    const metadata = await image.metadata();
    if (!metadata.format || !["jpeg", "png", "webp", "heif", "avif", "gif"].includes(metadata.format)) {
      throw new Error("unsupported");
    }
    const rotated = image.rotate();
    const [full, thumb] = await Promise.all([
      rotated
        .clone()
        .resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer({ resolveWithObject: true }),
      rotated.clone().resize(320, 320, { fit: "cover" }).webp({ quality: 78 }).toBuffer(),
    ]);
    return { full: full.data, thumb, width: full.info.width, height: full.info.height };
  } catch {
    throw new AppError("VALIDATION", "Не вдалося прочитати зображення. Підходять JPEG, PNG, WebP та AVIF.");
  }
}
