/**
 * Резервна копія бази на ваш комп'ютер: теку backups Git ігнорує.
 *
 *   npm run db:backup
 *
 * Копіює базу з DATABASE_URL. Іншу базу, наприклад робочу через тунель Railway, задає BACKUP_DATABASE_URL.
 * Потрібна програма pg_dump тієї ж версії, що й сервер, або запущений Docker.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createDump } from "../src/server/backup/dump.ts";
import { POSTGRES_URL_HINT, connectionProblem, isPostgresUrl } from "../src/server/db/url.ts";

const root = path.resolve(import.meta.dirname, "..");
const envFile = path.join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

async function main(): Promise<number> {
  const url = process.env.BACKUP_DATABASE_URL || process.env.DATABASE_URL;
  if (!isPostgresUrl(url)) throw new Error(`BACKUP_DATABASE_URL або DATABASE_URL: ${POSTGRES_URL_HINT}.`);
  const directory = path.join(root, "backups");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, `stockflow-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}.dump`);
  const manifest = await createDump(url, file);
  writeFileSync(file.replace(/\.dump$/, ".json"), JSON.stringify(manifest), { mode: 0o600 });
  const rows = Object.values(manifest.tables).reduce((sum, table) => sum + table.rows, 0);
  console.log(
    `Копію створено: ${path.relative(process.cwd(), file)}\nТаблиць: ${Object.keys(manifest.tables).length}, рядків: ${rows}, розмір: ${(manifest.size / 1024 ** 2).toFixed(1)} МБ.`,
  );
  console.log(`Перевірте, що вона відновлюється: npm run db:restore -- ${path.relative(process.cwd(), file)}`);
  return 0;
}

process.exitCode = await main().catch((error: unknown) => {
  console.error(`Копію не створено: ${connectionProblem(error)}`);
  return 1;
});
