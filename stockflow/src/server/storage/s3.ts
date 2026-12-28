import "server-only";
import { openAsBlob } from "node:fs";
import { env, isStorageConfigured } from "@/server/env";
import { AppError } from "@/server/errors";
import { type Bucket, openBucket } from "@/server/storage/bucket";

let bucket: Bucket | undefined;

function connection(): Bucket {
  if (!isStorageConfigured()) {
    throw new AppError("NOT_CONFIGURED", "Сховище фотографій ще не налаштоване. Товар можна зберегти без фото.");
  }
  const e = env();
  bucket ??= openBucket({
    endpoint: e.S3_ENDPOINT!,
    bucket: e.S3_BUCKET!,
    region: e.S3_REGION,
    accessKeyId: e.S3_ACCESS_KEY_ID!,
    secretAccessKey: e.S3_SECRET_ACCESS_KEY!,
    pathStyle: e.S3_FORCE_PATH_STYLE,
  });
  return bucket;
}

const failed = (action: string): AppError =>
  new AppError("UNAVAILABLE", `Сховище файлів недоступне: не вдалося ${action}.`);

/** Фото ніколи не змінюються, тому їх можна кешувати назавжди. Для файлів, які замінюються, потрібне "no-store". */
export async function putObject(
  key: string,
  data: Buffer,
  contentType: string,
  cacheControl = "private, max-age=31536000, immutable",
): Promise<void> {
  const response = await connection()(key, {
    method: "PUT",
    body: new Uint8Array(data),
    headers: { "content-type": contentType, "cache-control": cacheControl },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw failed("зберегти файл");
}

/** Великий файл читається з диска частинами і не займає пам'ять. */
export async function putFile(key: string, file: string, contentType: string): Promise<void> {
  const response = await connection()(key, {
    method: "PUT",
    body: await openAsBlob(file),
    headers: { "content-type": contentType, "cache-control": "no-store" },
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!response.ok) throw failed("зберегти файл");
}

export async function getObject(key: string): Promise<Response | null> {
  const response = await connection()(key, { signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw failed("отримати файл");
  return response;
}

export async function deleteObject(key: string): Promise<void> {
  const response = await connection()(key, { method: "DELETE", signal: AbortSignal.timeout(15_000) });
  if (!response.ok && response.status !== 404) throw failed("видалити файл");
}
