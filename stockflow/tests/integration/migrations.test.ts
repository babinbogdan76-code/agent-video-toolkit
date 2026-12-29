import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { type Readiness, checkReadiness, startGate } from "@/server/readiness";
import { TEST_DATABASE_URL } from "./support/database";

const URL_OF_COPY = TEST_DATABASE_URL.replace(/\/([^/?]+)_test/, "/$1_migrations_test");
const DATABASE = new URL(URL_OF_COPY).pathname.slice(1);
const LAST = readdirSync("prisma/migrations", { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
  .at(-1)!;

describe("міграції production", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "stockflow-migrations-"));
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: URL_OF_COPY }) });

  const asAdmin = async (sql: string): Promise<void> => {
    const admin = new pg.Client({ connectionString: URL_OF_COPY.replace(`/${DATABASE}`, "/postgres") });
    await admin.connect();
    await admin.query(sql).finally(() => admin.end());
  };
  const run = (args: string[], env: Record<string, string> = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, args, {
      encoding: "utf8",
      env: {
        ...process.env,
        DATABASE_URL: URL_OF_COPY,
        MIGRATION_DATABASE_URL: "",
        MIGRATIONS_DIR: directory,
        ALLOW_DESTRUCTIVE_MIGRATIONS: "",
        ...env,
      },
    });
    return { status, output: stdout + stderr };
  };
  const migrate = (env?: Record<string, string>) => run(["scripts/migrate.ts"], env);
  const add = (name: string, sql: string): void => {
    mkdirSync(path.join(directory, name), { recursive: true });
    writeFileSync(path.join(directory, name, "migration.sql"), sql);
  };
  const exists = async (table: string): Promise<boolean> =>
    (await client.$queryRaw<{ found: string | null }[]>`SELECT to_regclass(${table})::text AS found`)[0]!.found !==
    null;

  beforeAll(async () => {
    cpSync("prisma/migrations", directory, { recursive: true });
    await asAdmin(`DROP DATABASE IF EXISTS "${DATABASE}" WITH (FORCE)`);
    await asAdmin(`CREATE DATABASE "${DATABASE}"`);
  });
  afterAll(async () => {
    await client.$disconnect();
    await asAdmin(`DROP DATABASE IF EXISTS "${DATABASE}" WITH (FORCE)`);
    rmSync(directory, { recursive: true });
  });

  it("порожня база стає готовою лише після міграцій, повторний запуск нічого не змінює", async () => {
    const journal = vi.spyOn(console, "warn").mockImplementation(() => {});
    const hasStarted = startGate(() => checkReadiness(client, LAST));
    expect(await checkReadiness(client, LAST)).toEqual({ database: "ok", migrations: "pending" });
    expect(await hasStarted(), "нова версія не отримує користувачів до міграцій").toBe(false);
    expect(await hasStarted()).toBe(false);
    expect(journal.mock.calls.flat(), "причина в журналі названа один раз").toEqual([
      expect.stringMatching(/чекає на міграції.*Pre-deploy Command: node migrate\/scripts\/migrate\.ts/),
    ]);
    journal.mockRestore();
    expect(migrate()).toMatchObject({ status: 0 });
    expect(await checkReadiness(client, LAST)).toEqual({ database: "ok", migrations: "ok" });
    expect(await hasStarted()).toBe(true);
    expect(migrate()).toMatchObject({ status: 0, output: expect.stringContaining("Нових міграцій немає") });
  });

  it("збій бази не дає почати роботу, але не зупиняє копію застосунку, яка вже працює", async () => {
    const lost = new PrismaClient({
      adapter: new PrismaPg({ connectionString: URL_OF_COPY.replace(/:\d+\//, ":1/"), connectionTimeoutMillis: 1_000 }),
    });
    let database: () => Promise<Readiness> = () => checkReadiness(lost, LAST);
    const hasStarted = startGate(() => database());
    expect(await database()).toEqual({ database: "unavailable", migrations: "pending" });
    expect(await hasStarted()).toBe(false);
    database = () => checkReadiness(client, LAST);
    expect(await hasStarted()).toBe(true);
    database = () => checkReadiness(lost, LAST);
    expect(await hasStarted()).toBe(true);
    await lost.$disconnect();
  });

  it("міграція, що видаляє дані, не запускається без дозволу саме для неї", async () => {
    add("20990101000000_drop_notes", 'CREATE TABLE "extra" ("id" INT);\nALTER TABLE "suppliers" DROP COLUMN "notes";');
    const refused = migrate({ ALLOW_DESTRUCTIVE_MIGRATIONS: "20980101000000_other" });
    expect(refused.status).toBe(1);
    expect(refused.output).toContain("20990101000000_drop_notes");
    expect(refused.output).toContain("видаляє стовпець із даними");
    expect(await exists("extra"), "база не змінилася").toBe(false);
    expect(await checkReadiness(client, "20990101000000_drop_notes"), "нова версія не готова").toMatchObject({
      migrations: "pending",
    });
    expect(migrate({ ALLOW_DESTRUCTIVE_MIGRATIONS: "20990101000000_drop_notes" })).toMatchObject({ status: 0 });
    expect(await exists("extra")).toBe(true);
  });

  it("міграція з помилкою не змінює базу: стара версія працює, нова не запускається до виправлення", async () => {
    const broken = "20990102000000_broken";
    add(broken, 'CREATE TABLE "half_done" ("id" INT);\nINSERT INTO "no_such_table" VALUES (1);');
    expect(migrate()).toMatchObject({
      status: 1,
      output: expect.stringMatching(/20990102000000_broken.*no_such_table/s),
    });
    expect(await exists("half_done"), "репетицію відкочено").toBe(false);
    expect(
      await client.$queryRaw`SELECT 1 FROM _prisma_migrations WHERE migration_name = ${broken}`,
      "ручне втручання не потрібне",
    ).toEqual([]);
    expect(await checkReadiness(client, LAST), "попередня версія й далі готова").toMatchObject({ migrations: "ok" });
    expect(await checkReadiness(client, broken), "нова не готова").toMatchObject({ migrations: "pending" });
    add(broken, 'CREATE TABLE "half_done" ("id" INT);');
    expect(migrate()).toMatchObject({ status: 0 });
    expect(await checkReadiness(client, broken)).toMatchObject({ migrations: "ok" });
  });

  it("збій міграції, яку не можна перевірити наперед, блокує нові версії до ручного рішення", async () => {
    const broken = "20990103000000_concurrently";
    add(
      broken,
      'CREATE INDEX CONCURRENTLY "half_done_idx" ON "half_done" ("id");\nINSERT INTO "no_such_table" VALUES (1);',
    );
    expect(migrate()).toMatchObject({ status: 1, output: expect.stringContaining("Перевірити наперед не можна") });
    expect(await checkReadiness(client, LAST), "попередня версія й далі готова").toMatchObject({ migrations: "ok" });
    expect(migrate(), "повтор не обходить помилку").toMatchObject({
      status: 1,
      output: expect.stringContaining("Якщо міграція не пройшла"),
    });

    // Дії з RAILWAY_DEPLOYMENT.md: позначити міграцію відкоченою, виправити і розгорнути знову.
    expect(run(["node_modules/prisma/build/index.js", "migrate", "resolve", "--rolled-back", broken])).toMatchObject({
      status: 0,
    });
    add(
      broken,
      'DROP INDEX IF EXISTS "half_done_idx";\nCREATE INDEX CONCURRENTLY "half_done_idx" ON "half_done" ("id");',
    );
    expect(migrate()).toMatchObject({ status: 0 });
    expect(await checkReadiness(client, broken)).toMatchObject({ migrations: "ok" });
  });

  it("помилка в посиланні на базу пояснюється відразу в кожному сценарії", () => {
    const link = "${{Postgres.DATABASE_URL}}";
    const hint = "потрібна адреса PostgreSQL. На Railway це посилання ${{Postgres.DATABASE_URL}}";
    for (const url of ["", link])
      expect(migrate({ DATABASE_URL: url })).toMatchObject({
        status: 1,
        output: expect.stringContaining(`DATABASE_URL: ${hint}`),
      });
    expect(migrate({ MIGRATION_DATABASE_URL: link })).toMatchObject({
      status: 1,
      output: expect.stringContaining(`MIGRATION_DATABASE_URL: ${hint}`),
    });
    expect(run(["scripts/restore.ts", "latest"], { RESTORE_DATABASE_URL: link })).toMatchObject({
      status: 1,
      output: expect.stringContaining(`RESTORE_DATABASE_URL: ${hint}`),
    });
    expect(run(["scripts/reset-link.ts", "a@example.com"], { DATABASE_URL: link })).toMatchObject({
      status: 1,
      output: expect.stringContaining(`DATABASE_URL: ${hint}`),
    });
  });

  it("неправильний пароль до бази зупиняє міграції відразу і не потрапляє в журнал", () => {
    const wrong = new URL(URL_OF_COPY);
    wrong.password = "таємний-пароль";
    const { status, output } = migrate({ DATABASE_URL: wrong.href });
    expect(status).toBe(1);
    expect(output).not.toContain("таємний");
    expect(output).not.toContain(encodeURIComponent("таємний"));
  });
});
