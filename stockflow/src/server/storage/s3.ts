import "server-only";
import { AwsClient } from "aws4fetch";
import { env, isStorageConfigured } from "@/server/env";
import { AppError } from "@/server/errors";

/**
 * Мінімальний клієнт S3-сумісного сховища (Railway Buckets, Cloudflare R2, AWS S3, MinIO).
 * Підпис AWS SigV4 рахує aws4fetch: повний AWS SDK для чотирьох операцій зайвий.
 */
let client: AwsClient | undefined;

function connection(): { client: AwsClient; url: (key: string) => string } {
  if (!isStorageConfigured()) {
    throw new AppError("NOT_CONFIGURED", "Сховище фотографій ще не налаштоване. Товар можна зберегти без фото.");
  }
  const e = env();
  client ??= new AwsClient({
    accessKeyId: e.S3_ACCESS_KEY_ID!,
    secretAccessKey: e.S3_SECRET_ACCESS_KEY!,
    region: e.S3_REGION ?? "auto",
    service: "s3",
    retries: 2,
  });
  const endpoint = new URL(e.S3_ENDPOINT!);
  return {
    client,
    url: (key) => {
      const path = key.split("/").map(encodeURIComponent).join("/");
      return e.S3_FORCE_PATH_STYLE
        ? `${endpoint.origin}/${e.S3_BUCKET}/${path}`
        : `${endpoint.protocol}//${e.S3_BUCKET}.${endpoint.host}/${path}`;
    },
  };
}

const failed = (action: string): AppError => new AppError("UNAVAILABLE", `Сховище фотографій недоступне: не вдалося ${action}.`);

export async function putObject(key: string, data: Buffer, contentType: string): Promise<void> {
  const { client, url } = connection();
  const response = await client.fetch(url(key), {
    method: "PUT",
    body: new Uint8Array(data),
    headers: { "content-type": contentType, "cache-control": "private, max-age=31536000, immutable" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw failed("зберегти файл");
}

export async function getObject(key: string): Promise<Response | null> {
  const { client, url } = connection();
  const response = await client.fetch(url(key), { signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw failed("отримати файл");
  return response;
}

export async function deleteObject(key: string): Promise<void> {
  const { client, url } = connection();
  const response = await client.fetch(url(key), { method: "DELETE", signal: AbortSignal.timeout(15_000) });
  if (!response.ok && response.status !== 404) throw failed("видалити файл");
}
