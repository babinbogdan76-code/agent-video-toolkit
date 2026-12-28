import { execFileSync } from "node:child_process";
import pg from "pg";
import { TEST_DATABASE_URL } from "./database";

/** Щоразу створює чисту базу з міграцій: тести перевіряють саме ту схему, яка потрапить у production. */
export default async function setup(): Promise<void> {
  const url = new URL(TEST_DATABASE_URL);
  if (!["localhost", "127.0.0.1", "postgres"].includes(url.hostname) || !url.pathname.endsWith("_test")) {
    throw new Error(
      "Інтеграційні тести видаляють базу, тому працюють лише з локальною базою, назва якої закінчується на _test.",
    );
  }
  const name = url.pathname.slice(1);
  const admin = new pg.Client({ connectionString: TEST_DATABASE_URL.replace(url.pathname, "/postgres") });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL, MIGRATION_DATABASE_URL: "" },
    stdio: ["ignore", "ignore", "inherit"],
  });
}
