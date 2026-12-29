/**
 * Міграції production: Pre-deploy Command на Railway та npm run db:deploy.
 *
 * Перед prisma migrate deploy перевіряє нові міграції двічі:
 *   1) якщо якась із них видаляє або переписує дані, зупиняється, доки власник не назве її в ALLOW_DESTRUCTIVE_MIGRATIONS;
 *   2) виконує їх у транзакції, яку завжди відкочує. Prisma запускає команди міграції по черзі, тому без репетиції
 *      помилка посередині лишила б схему напівзміненою.
 * Будь-який ненульовий код виходу означає, що Railway не запустить нову версію, а попередня працюватиме далі.
 *
 * Якщо DATABASE_URL містить інший логін, ніж MIGRATION_DATABASE_URL, наприкінці сценарій створює для застосунку
 * обліковий запис із мінімальними правами (docs/SECURITY.md).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { POSTGRES_URL_HINT, connectionProblem, isPostgresUrl } from "../src/server/db/url.ts";
import { destructiveStatements, isTransactional } from "./lib/destructive-sql.ts";

const root = path.resolve(import.meta.dirname, "..");
// Іншу теку задають лише тести: її ж читає prisma.config.ts.
const migrationsDir = process.env.MIGRATIONS_DIR
  ? path.resolve(process.env.MIGRATIONS_DIR)
  : path.join(root, "prisma/migrations");
const WAIT_FOR_DATABASE_MS = 60_000;

if (existsSync(path.join(root, ".env"))) process.loadEnvFile(path.join(root, ".env"));

/** На першому розгортанні база може ще запускатися, тому чекаємо на неї, а не падаємо відразу. */
async function connect(url: string): Promise<pg.Client> {
  const deadline = Date.now() + WAIT_FOR_DATABASE_MS;
  for (let explained = ""; ;) {
    const client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: 5_000,
      application_name: "stockflow-migrate",
    });
    try {
      await client.connect();
      return client;
    } catch (error) {
      // Неправильний пароль або назва бази самі не виправляться.
      if (/^(28|3D)/.test((error as { code?: string }).code ?? "")) throw error;
      const problem = connectionProblem(error);
      if (Date.now() > deadline)
        throw new Error(
          `база не відповіла за хвилину (${problem}). Перевірте, чи працює сервіс PostgreSQL і чи правильна адреса в DATABASE_URL.`,
        );
      if (problem !== explained) console.warn(`База ще не відповідає (${problem}). Чекаємо до хвилини.`);
      explained = problem;
      await sleep(2_000);
    }
  }
}

interface History {
  applied: Set<string>;
  failed: string[];
}

async function readHistory(client: pg.Client): Promise<History> {
  const { rows: tables } = await client.query<{ found: string | null }>(
    "SELECT to_regclass('_prisma_migrations')::text AS found",
  );
  if (!tables[0]?.found) return { applied: new Set(), failed: [] };
  const { rows } = await client.query<{ migration_name: string; finished_at: Date | null }>(
    "SELECT migration_name, finished_at FROM _prisma_migrations WHERE rolled_back_at IS NULL",
  );
  return {
    applied: new Set(rows.filter((row) => row.finished_at).map((row) => row.migration_name)),
    failed: rows.filter((row) => !row.finished_at).map((row) => row.migration_name),
  };
}

interface Migration {
  name: string;
  sql: string;
}

function pendingMigrations(applied: Set<string>): Migration[] {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !applied.has(entry.name))
    .map((entry) => ({ name: entry.name, file: path.join(migrationsDir, entry.name, "migration.sql") }))
    .filter(({ file }) => existsSync(file))
    .map(({ name, file }) => ({ name, sql: readFileSync(file, "utf8") }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Репетиція: повертає назву міграції, з якої перевірити наперед уже не можна, або null, якщо перевірено все. */
async function rehearse(client: pg.Client, pending: Migration[]): Promise<string | null> {
  await client.query("BEGIN");
  try {
    // Застосунок у цей час працює: якщо таблиця зайнята, краще спробувати пізніше, ніж зупинити продажі.
    await client.query("SET LOCAL lock_timeout = '10s'");
    for (const { name, sql } of pending) {
      if (!isTransactional(sql)) return name;
      await client.query(sql).catch((error: unknown) => {
        throw new Error(
          `міграція «${name}» має помилку: ${error instanceof Error ? error.message : String(error)}\nБаза не змінилася.`,
        );
      });
    }
    return null;
  } finally {
    await client.query("ROLLBACK");
  }
}

async function main(): Promise<number> {
  const { DATABASE_URL = "", MIGRATION_DATABASE_URL } = process.env;
  if (MIGRATION_DATABASE_URL && !isPostgresUrl(MIGRATION_DATABASE_URL))
    throw new Error(`MIGRATION_DATABASE_URL: ${POSTGRES_URL_HINT}.`);
  if (!isPostgresUrl(DATABASE_URL)) throw new Error(`DATABASE_URL: ${POSTGRES_URL_HINT}.`);
  const client = await connect(MIGRATION_DATABASE_URL || DATABASE_URL);
  try {
    const status = await deploy(client);
    if (status === 0 && MIGRATION_DATABASE_URL) await ensureLogin(client, DATABASE_URL);
    return status;
  } finally {
    await client.end();
  }
}

/**
 * Обмежений обліковий запис застосунку. Створюється або оновлюється під час кожного розгортання, тому після зміни пароля
 * чи відновлення бази на новому сервері окремо робити нічого не треба.
 */
async function ensureLogin(client: pg.Client, url: string): Promise<void> {
  const { username, password } = new URL(url);
  const login = decodeURIComponent(username);
  const { rows } = await client.query<{ owner: boolean; administrator: boolean | null }>(
    `SELECT $1 = current_user AS owner,
       (SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication FROM pg_roles WHERE rolname = $1) AS administrator`,
    [login],
  );
  if (rows[0]!.owner) return;
  if (rows[0]!.administrator)
    throw new Error(
      `обліковий запис «${login}» у DATABASE_URL має права адміністратора. Вкажіть новий логін: сценарій створить його з мінімальними правами.`,
    );
  if (!password) throw new Error("у DATABASE_URL немає пароля для обмеженого облікового запису.");
  await client.query("BEGIN");
  try {
    // Пароль передається параметром, тому не потрапляє в текст команди, який сервер може записати у свій журнал.
    await client.query("SELECT set_config('stockflow.login', $1, true), set_config('stockflow.password', $2, true)", [
      login,
      decodeURIComponent(password),
    ]);
    await client.query(`DO $$
      DECLARE
        login text := current_setting('stockflow.login');
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = login) THEN
          EXECUTE format('CREATE ROLE %I NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS', login);
        END IF;
        EXECUTE format('ALTER ROLE %I LOGIN PASSWORD %L', login, current_setting('stockflow.password'));
        EXECUTE format('GRANT stockflow_auth TO %I WITH INHERIT TRUE, SET FALSE', login);
        EXECUTE format('GRANT stockflow_app TO %I WITH INHERIT FALSE, SET TRUE', login);
      END $$`);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
  // Міграції застосовано за однією адресою, а застосунок працюватиме за іншою: це має бути та сама база.
  const place = "SELECT current_database() || ' ' || pg_postmaster_start_time()::text AS place";
  const limited = await connect(url);
  const [here, there] = await Promise.all([client, limited].map((one) => one.query<{ place: string }>(place))).finally(
    () => limited.end(),
  );
  if (here!.rows[0]!.place !== there!.rows[0]!.place)
    throw new Error("DATABASE_URL і MIGRATION_DATABASE_URL вказують на різні бази.");
  console.warn(`Обліковий запис «${login}» має мінімальні права.`);
}

async function deploy(client: pg.Client): Promise<number> {
  const { applied, failed } = await readHistory(client);
  if (failed.length > 0) {
    console.error(
      `Міграція «${failed[0]}» раніше завершилася помилкою, тому нові не запускаємо.\nЩо робити: RAILWAY_DEPLOYMENT.md, розділ «Якщо міграція не пройшла».`,
    );
    return 1;
  }

  const pending = pendingMigrations(applied);
  const allowed = new Set((process.env.ALLOW_DESTRUCTIVE_MIGRATIONS ?? "").split(",").map((name) => name.trim()));
  const blocked = pending
    .map(({ name, sql }) => ({ name, findings: destructiveStatements(sql) }))
    .filter(({ name, findings }) => findings.length > 0 && !allowed.has(name));
  if (blocked.length > 0) {
    console.error("Міграцію зупинено: вона може безповоротно змінити дані. База не змінилася.\n");
    for (const { name, findings } of blocked) {
      console.error(name);
      for (const { reason, statement } of findings) console.error(`  ${reason}: ${statement}`);
    }
    console.error(
      `\nСпершу зробіть резервну копію. Якщо все правильно, додайте змінну\nALLOW_DESTRUCTIVE_MIGRATIONS=${blocked.map(({ name }) => name).join(",")}\nі розгорніть версію ще раз.`,
    );
    return 1;
  }

  if (pending.length > 0) {
    const unchecked = await rehearse(client, pending);
    console.warn(
      `Нових міграцій: ${pending.length}. ${unchecked ? `Перевірити наперед не можна, починаючи з «${unchecked}»: вона працює поза транзакцією.` : "Перевірку наперед пройдено."}`,
    );
  } else {
    console.warn("Нових міграцій немає.");
  }
  const cli = path.join(path.dirname(createRequire(import.meta.url).resolve("prisma/package.json")), "build/index.js");
  const { status } = spawnSync(process.execPath, [cli, "migrate", "deploy"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, CHECKPOINT_DISABLE: "1", PRISMA_HIDE_UPDATE_MESSAGE: "1" },
  });
  return status ?? 1;
}

process.exitCode = await main().catch((error: unknown) => {
  // Рядок підключення з паролем у повідомленнях драйвера не трапляється, але стек журналу не потрібен.
  console.error(`Міграції не виконано: ${connectionProblem(error)}`);
  return 1;
});
