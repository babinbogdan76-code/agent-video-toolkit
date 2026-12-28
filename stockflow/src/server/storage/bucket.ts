/**
 * Мінімальний клієнт S3-сумісного сховища (Railway Buckets, Cloudflare R2, AWS S3, MinIO).
 * Підпис AWS SigV4 рахує aws4fetch: повний AWS SDK для чотирьох операцій зайвий.
 * Файл використовують і сценарії з теки scripts, тому він не імпортує модулів застосунку.
 */
import { AwsClient } from "aws4fetch";

export interface BucketSettings {
  endpoint: string;
  bucket: string;
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Адреса виду https://сховище/корзина/файл замість https://корзина.сховище/файл. */
  pathStyle?: boolean;
}

export type Bucket = (key: string, init?: RequestInit) => Promise<Response>;

export function openBucket({
  endpoint,
  bucket,
  region = "auto",
  accessKeyId,
  secretAccessKey,
  pathStyle = false,
}: BucketSettings): Bucket {
  const client = new AwsClient({ accessKeyId, secretAccessKey, region, service: "s3", retries: 2 });
  const { origin, protocol, host } = new URL(endpoint);
  const base = pathStyle ? `${origin}/${bucket}` : `${protocol}//${bucket}.${host}`;
  return (key, init) => client.fetch(`${base}/${key.split("/").map(encodeURIComponent).join("/")}`, init);
}
