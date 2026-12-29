/**
 * Відновлення бази з резервної копії та перевірка, що копія справна.
 *
 *   npm run db:restore -- <копія>
 *
 * Копія: файл .dump на комп'ютері або місце у сховищі (latest, daily/28, monthly/12, manual/01). Для сховища потрібні
 * змінні S3_*: їх додає команда railway run (RAILWAY_DEPLOYMENT.md, розділ «Відновлення з копії»).
 *
 * Без RESTORE_DATABASE_URL копія відновлюється у тимчасовий PostgreSQL у Docker, порівнюється з описом і видаляється.
 * З RESTORE_DATABASE_URL дані потрапляють у вказану базу. Вона має бути порожньою: наявних даних сценарій не змінює.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { type Manifest, compareWithManifest, serverMajor, sha256 } from "../src/server/backup/dump.ts";
import { dockerAvailable, runPostgresTool } from "../src/server/backup/tools.ts";
import { POSTGRES_URL_HINT, connectionProblem, isPostgresUrl } from "../src/server/db/url.ts";
import { type Bucket, openBucket } from "../src/server/storage/bucket.ts";

const root = path.resolve(import.meta.dirname, "..");
const envFile = path.join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

function storage(): Bucket {
  const { S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_FORCE_PATH_STYLE } =
    process.env;
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY)
    throw new Error(
      "Щоб узяти копію зі сховища, потрібні змінні S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID і S3_SECRET_ACCESS_KEY.",
    );
  return openBucket({
    endpoint: S3_ENDPOINT,
    bucket: S3_BUCKET,
    region: S3_REGION || undefined,
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
    pathStyle: S3_FORCE_PATH_STYLE === "true",
  });
}

/** Завантажує копію та її опис у теку backups: це водночас і запасна копія поза Railway. */
async function download(name: string): Promise<string> {
  const bucket = storage();
  const get = async (key: string): Promise<Response> => {
    const response = await bucket(key);
    if (!response.ok)
      throw new Error(
        response.status === 404 ? `У сховищі немає копії ${name}.` : `Сховище відповіло кодом ${response.status}.`,
      );
    return response;
  };
  const key =
    name === "latest" ? ((await (await get("backups/latest.json")).json()) as { key: string }).key : `backups/${name}`;
  const manifest = await (await get(`${key}.json`)).text();
  const { createdAt } = JSON.parse(manifest) as Manifest;
  const directory = process.env.BACKUP_DIR || path.join(root, "backups");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, `stockflow-${createdAt.slice(0, 19).replaceAll(":", "-")}.dump`);
  await pipeline(
    Readable.fromWeb((await get(`${key}.dump`)).body as Parameters<typeof Readable.fromWeb>[0]),
    createWriteStream(file, { mode: 0o600 }),
  );
  writeFileSync(file.replace(/\.dump$/, ".json"), manifest, { mode: 0o600 });
  console.log(`Завантажено копію від ${createdAt}: ${file}`);
  return file;
}

function docker(args: string[], env: Record<string, string> = {}): string {
  const { status, stdout, stderr } = spawnSync("docker", args, { encoding: "utf8", env: { ...process.env, ...env } });
  if (status !== 0) throw new Error(`Docker: ${stderr.trim() || "команда не виконалася"}`);
  return stdout.trim();
}

interface Target {
  url: string;
  remove: () => void;
}

function temporaryServer(major: number): Target {
  if (!dockerAvailable())
    throw new Error("Для перевірки потрібен запущений Docker. Або вкажіть порожню базу в RESTORE_DATABASE_URL.");
  const name = `stockflow-restore-${randomBytes(4).toString("hex")}`;
  const password = randomBytes(16).toString("hex");
  docker(
    [
      "run",
      "-d",
      "--rm",
      "--name",
      name,
      "-e",
      "POSTGRES_PASSWORD",
      "-p",
      "127.0.0.1::5432",
      `postgres:${major}-alpine`,
    ],
    { POSTGRES_PASSWORD: password },
  );
  const port = docker(["port", name, "5432/tcp"]).split("\n")[0]!.split(":").pop();
  return {
    url: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`,
    remove: () => docker(["rm", "-f", name]),
  };
}

async function connect(url: string): Promise<pg.Client> {
  for (let attempt = 1; ; attempt++) {
    const client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: 5_000,
      application_name: "stockflow-restore",
    });
    try {
      await client.connect();
      return client;
    } catch (error) {
      if (/^(28|3D)/.test((error as { code?: string }).code ?? "") || attempt === 30) throw error;
      await sleep(1_000);
    }
  }
}

async function restore(file: string, manifest: Manifest, url: string): Promise<string[]> {
  const client = await connect(url);
  try {
    const { rows } = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v', 'm', 'S')",
    );
    if (rows[0]!.count > 0)
      throw new Error("База для відновлення не порожня. Створіть нову: наявних даних сценарій не змінює.");
    const major = await serverMajor(client);
    if (major < manifest.postgres)
      throw new Error(
        `Копію зроблено PostgreSQL ${manifest.postgres}, а база для відновлення має версію ${major}. Потрібна не старіша.`,
      );
    // Ролі належать серверу, а не базі, тому в копії їх немає.
    await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockflow_app') THEN
        CREATE ROLE stockflow_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockflow_auth') THEN
        CREATE ROLE stockflow_auth NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      END IF;
      IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
        EXECUTE format('GRANT stockflow_app TO %I', current_user);
      END IF;
    END $$`);
    // Одна транзакція: після помилки база лишається порожньою.
    await runPostgresTool(
      "pg_restore",
      manifest.postgres,
      url,
      ["--no-owner", "--single-transaction", `--dbname=${decodeURIComponent(new URL(url).pathname.slice(1))}`],
      { input: file },
    );
    await client.query("ANALYZE");
    return await compareWithManifest(client, manifest);
  } finally {
    await client.end();
  }
}

async function main(): Promise<number> {
  const name = process.argv[2];
  if (!name) {
    console.error("Вкажіть копію: npm run db:restore -- latest або npm run db:restore -- backups/файл.dump");
    return 1;
  }
  const given = process.env.RESTORE_DATABASE_URL;
  if (given && !isPostgresUrl(given)) throw new Error(`RESTORE_DATABASE_URL: ${POSTGRES_URL_HINT}.`);
  const file = existsSync(name) ? path.resolve(name) : await download(name);
  const description = file.replace(/\.dump$/, ".json");
  if (!existsSync(description)) throw new Error(`Немає опису копії: ${description}`);
  const manifest = JSON.parse(readFileSync(description, "utf8")) as Manifest;
  if ((await sha256(file)) !== manifest.sha256)
    throw new Error("Файл копії пошкоджено або опис належить іншій копії. Візьміть іншу.");

  const target: Target = given ? { url: given, remove: () => {} } : temporaryServer(manifest.postgres);
  try {
    const problems = await restore(file, manifest, target.url);
    if (problems.length > 0) {
      console.error(`Відновлена база відрізняється від копії:\n  ${problems.join("\n  ")}`);
      return 1;
    }
    const tables = Object.values(manifest.tables);
    console.log(
      `Копію від ${manifest.createdAt} відновлено: таблиць ${tables.length}, рядків ${tables.reduce((sum, table) => sum + table.rows, 0)}. Кожна збігається з оригіналом, залишки відповідають журналу.`,
    );
    console.log(
      given
        ? "База готова до роботи. Застосуйте міграції (вони додадуть зміни, новіші за копію) і спрямуйте на неї DATABASE_URL."
        : "Це була перевірка: тимчасову базу видалено.",
    );
    return 0;
  } finally {
    target.remove();
  }
}

process.exitCode = await main().catch((error: unknown) => {
  console.error(`Не відновлено: ${connectionProblem(error)}`);
  return 1;
});
