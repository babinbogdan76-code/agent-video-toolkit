import "server-only";
import { openAsBlob } from "node:fs";
import { env, isStorageConfigured } from "@/server/env";
import { AppError } from "@/server/errors";
import { logger } from "@/server/logger";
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

/** Користувач бачить лише, що не вдалося. Причина (ключ, назва чи адреса) потрібна тому, хто підключає сховище. */
function failed(action: string, cause: unknown): AppError {
  logger.error("Сховище файлів не виконало запит", cause);
  return new AppError("UNAVAILABLE", `Сховище файлів недоступне: не вдалося ${action}.`);
}

async function send(action: string, key: string, init: RequestInit): Promise<Response> {
  const bucket = connection();
  const response = await bucket(key, init).catch((error: Error) => {
    // Node.js каже лише «fetch failed», а що саме сталося, пише в cause.
    throw failed(action, error.cause ?? error);
  });
  if (response.ok || (response.status === 404 && init.method !== "PUT")) return response;
  const code = /<Code>(\w+)<\/Code>/.exec(await response.text().catch(() => ""))?.[1];
  throw failed(action, new Error(`код ${response.status}${code ? `, ${code}` : ""}`));
}

/** Фото ніколи не змінюються, тому їх можна кешувати назавжди. Для файлів, які замінюються, потрібне "no-store". */
export async function putObject(
  key: string,
  data: Buffer,
  contentType: string,
  cacheControl = "private, max-age=31536000, immutable",
): Promise<void> {
  await send("зберегти файл", key, {
    method: "PUT",
    body: new Uint8Array(data),
    headers: { "content-type": contentType, "cache-control": cacheControl },
    signal: AbortSignal.timeout(30_000),
  });
}

/** Великий файл читається з диска частинами і не займає пам'ять. */
export async function putFile(key: string, file: string, contentType: string): Promise<void> {
  await send("зберегти файл", key, {
    method: "PUT",
    body: await openAsBlob(file),
    headers: { "content-type": contentType, "cache-control": "no-store" },
    signal: AbortSignal.timeout(10 * 60_000),
  });
}

export async function getObject(key: string): Promise<Response | null> {
  const response = await send("отримати файл", key, { signal: AbortSignal.timeout(15_000) });
  return response.status === 404 ? null : response;
}

export async function deleteObject(key: string): Promise<void> {
  await send("видалити файл", key, { method: "DELETE", signal: AbortSignal.timeout(15_000) });
}
