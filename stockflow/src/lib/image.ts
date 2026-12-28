"use client";

const MAX_SIDE = 2000;
const UPLOADABLE = /^image\/(jpeg|png|webp|avif)$/;
export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif";

/**
 * Зменшує фото ще на телефоні: замість 5-10 МБ мобільним інтернетом іде кілька сотень кілобайт.
 * Перемальовування також прибирає з файлу координати місця зйомки.
 */
export async function prepareImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bitmap) {
    if (UPLOADABLE.test(file.type)) return file;
    throw new Error("Цей формат фото не відкривається. Збережіть його як JPEG або PNG.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) return file;
  // JPEG не має прозорості: без білого тла прозорі ділянки стали б чорними.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
  return blob ?? file;
}
