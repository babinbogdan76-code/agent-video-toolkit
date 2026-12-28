/** Повна копія бази разом з описом, за яким після відновлення перевіряється кожна таблиця. */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { runPostgresTool } from "./tools.ts";

/** Чинні сеанси та посилання для відновлення пароля в копію не потрапляють: після відновлення всі входять знову. */
const SKIPPED_TABLES = ["sessions", "verifications", "rate_limits", "backups"];

interface TableState {
  rows: number;
  /** Не залежить від порядку рядків, але змінюється, якщо відрізняється хоч одне значення. */
  checksum: string;
}

export interface DatabaseState {
  migration: string | null;
  tables: Record<string, TableState>;
  /** Кількість тригерів, політик доступу, обмежень, індексів, функцій і прав ролей застосунку. */
  objects: Record<string, number>;
}

export interface Manifest extends DatabaseState {
  format: 1;
  createdAt: string;
  /** Версія PostgreSQL, з якою зроблено копію. База для відновлення має бути не старішою. */
  postgres: number;
  size: number;
  sha256: string;
}

export const serverMajor = async (client: pg.Client): Promise<number> =>
  Math.floor(
    Number(
      (await client.query<{ version: string }>("SELECT current_setting('server_version_num') AS version")).rows[0]!
        .version,
    ) / 10_000,
  );

/** Викликається всередині транзакції: усі таблиці описуються в один момент часу. */
export async function describeDatabase(client: pg.Client): Promise<DatabaseState> {
  // Текст рядків, з якого рахуються контрольні суми, не повинен залежати від налаштувань сервера.
  await client.query(
    "SET LOCAL TimeZone = 'UTC'; SET LOCAL DateStyle = 'ISO, YMD'; SET LOCAL IntervalStyle = 'postgres'; SET LOCAL extra_float_digits = 1; SET LOCAL bytea_output = 'hex'",
  );
  const { rows: names } = await client.query<{ name: string }>(
    "SELECT c.relname AS name FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname <> ALL ($1) ORDER BY 1",
    [SKIPPED_TABLES],
  );
  const tables: Record<string, TableState> = {};
  for (const { name } of names) {
    const { rows } = await client.query<{ rows: string; checksum: string }>(
      `SELECT count(*) AS rows, COALESCE(sum(hashtextextended(t::text, 0)), 0)::text AS checksum FROM public.${pg.escapeIdentifier(name)} t`,
    );
    tables[name] = { rows: Number(rows[0]!.rows), checksum: rows[0]!.checksum };
  }
  const { rows: objects } = await client.query<Record<string, number>>(`
    SELECT
      (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal)::int AS triggers,
      (SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relnamespace = 'public'::regnamespace)::int AS policies,
      (SELECT count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype IN ('c', 'f', 'p', 'u'))::int AS constraints,
      (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public')::int AS indexes,
      (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'sf\\_%')::int AS functions,
      (SELECT count(*) FROM pg_class c, aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
        WHERE c.relnamespace = 'public'::regnamespace AND r.rolname IN ('stockflow_app', 'stockflow_auth'))::int AS "tableGrants",
      (SELECT count(*) FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid, aclexplode(t.attacl) a JOIN pg_roles r ON r.oid = a.grantee
        WHERE c.relnamespace = 'public'::regnamespace AND r.rolname IN ('stockflow_app', 'stockflow_auth'))::int AS "columnGrants"`);
  const history = tables._prisma_migrations
    ? await client.query<{ name: string | null }>(
        "SELECT max(migration_name) AS name FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL",
      )
    : null;
  return { migration: history?.rows[0]?.name ?? null, tables, objects: objects[0]! };
}

export async function sha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/**
 * Копіює базу у файл формату pg_dump. Опис рахується в тому самому знімку даних, що й копія, тому продажі,
 * проведені під час копіювання, не потрапляють ні туди, ні туди.
 */
export async function createDump(url: string, file: string): Promise<Manifest> {
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 10_000,
    application_name: "stockflow-backup",
  });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows } = await client.query<{ snapshot: string }>("SELECT pg_export_snapshot() AS snapshot");
    const createdAt = new Date().toISOString();
    const state = await describeDatabase(client);
    const postgres = await runPostgresTool(
      "pg_dump",
      await serverMajor(client),
      url,
      [
        "--format=custom",
        "--no-owner",
        "--lock-wait-timeout=30s",
        `--snapshot=${rows[0]!.snapshot}`,
        ...SKIPPED_TABLES.map((name) => `--exclude-table-data=public.${name}`),
      ],
      { output: file },
    );
    return { format: 1, createdAt, postgres, ...state, size: (await stat(file)).size, sha256: await sha256(file) };
  } finally {
    await client.end();
  }
}

/** Порівнює відновлену базу з описом копії. Порожній перелік означає, що все на місці. */
export async function compareWithManifest(client: pg.Client, manifest: Manifest): Promise<string[]> {
  const problems: string[] = [];
  await client.query("BEGIN READ ONLY");
  try {
    const state = await describeDatabase(client);
    for (const name of new Set([...Object.keys(manifest.tables), ...Object.keys(state.tables)])) {
      const expected = manifest.tables[name];
      const actual = state.tables[name];
      if (expected?.rows !== actual?.rows)
        problems.push(
          `Таблиця ${name}: у копії ${expected?.rows ?? "її немає"}, відновлено ${actual?.rows ?? "нічого"}`,
        );
      else if (expected?.checksum !== actual?.checksum)
        problems.push(`Таблиця ${name}: кількість рядків збігається, але вміст відрізняється`);
    }
    for (const [name, expected] of Object.entries(manifest.objects)) {
      if (state.objects[name] !== expected)
        problems.push(`Захист і структура бази (${name}): було ${expected}, відновлено ${state.objects[name] ?? 0}`);
    }
    if (state.objects.functions) {
      const { rows } = await client.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM organizations o, sf_stock_mismatches(o.id)",
      );
      if (rows[0]!.count > 0) problems.push(`Залишків, що не збігаються з журналом рухів: ${rows[0]!.count}`);
    }
  } finally {
    await client.query("ROLLBACK");
  }
  return problems;
}
