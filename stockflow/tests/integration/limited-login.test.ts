import { spawnSync } from "node:child_process";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "./support/database";
import { addProduct, createOrg, sell } from "./support/factory";

const LOGIN = "stockflow_login_test";
const PASSWORD = "п@роль/1 'лапки'";

const withLogin = (username: string, password: string, database?: string): string => {
  const url = new URL(TEST_DATABASE_URL);
  url.username = username;
  url.password = encodeURIComponent(password);
  if (database) url.pathname = `/${database}`;
  return url.href;
};

function migrate(databaseUrl: string) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/migrate.ts"], {
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: databaseUrl, MIGRATION_DATABASE_URL: TEST_DATABASE_URL },
  });
  return { status, output: stdout + stderr };
}

async function connect(url: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

describe("обмежений обліковий запис бази", () => {
  let mine: Awaited<ReturnType<typeof createOrg>>;
  let limited: pg.Client;
  /** Код помилки PostgreSQL або null, якщо команда виконалася. */
  const refusal = (sql: string): Promise<string | null> =>
    limited.query(sql).then(
      () => null,
      (error: { code?: string }) => error.code ?? "?",
    );

  beforeAll(async () => {
    mine = await createOrg();
    // Дві організації: без ізоляції обмежений логін побачив би чеки обох.
    for (const ctx of [mine, await createOrg()]) {
      const { variantId } = await addProduct(ctx, { quantity: "5", price: "20" });
      await sell(ctx, [{ variantId, quantity: "1" }], "20");
    }
    expect(migrate(withLogin(LOGIN, PASSWORD))).toMatchObject({
      status: 0,
      output: expect.stringContaining("має мінімальні права"),
    });
    limited = await connect(withLogin(LOGIN, PASSWORD));
  });
  afterAll(async () => {
    await limited?.end();
    const admin = await connect(TEST_DATABASE_URL);
    await admin.query(`DROP ROLE IF EXISTS ${LOGIN}`).finally(() => admin.end());
  });

  it("поза транзакцією організації недоступні ні продажі, ні залишки, ні журнали, ні чужі файли сервера", async () => {
    const { rows } = await limited.query(
      "SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname = current_user",
    );
    expect(rows).toEqual([{ rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false }]);
    const { rows: tables } = await limited.query<{ name: string }>(
      `SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
         AND (has_table_privilege(oid, 'SELECT') OR has_any_column_privilege(oid, 'SELECT, INSERT, UPDATE')) ORDER BY 1`,
    );
    expect(tables.map(({ name }) => name)).toEqual([
      "_prisma_migrations",
      "accounts",
      "backups",
      "categories",
      "invitations",
      "memberships",
      "organizations",
      "rate_limits",
      "role_permissions",
      "roles",
      "sessions",
      "settings",
      "users",
      "verifications",
    ]);
    expect(await refusal("SELECT * FROM sales")).toBe("42501");
    expect(await refusal("SELECT * FROM products")).toBe("42501");
    expect(await refusal("UPDATE memberships SET status = 'ACTIVE'")).toBe("42501");
    expect(await refusal("INSERT INTO role_permissions SELECT * FROM role_permissions")).toBe("42501");
    expect(await refusal("ALTER TABLE sales DISABLE ROW LEVEL SECURITY")).toBe("42501");
    expect(await refusal("CREATE TABLE extra (id int)")).toBe("42501");
    expect(await refusal("SELECT * FROM pg_authid")).toBe("42501");
    expect(await refusal("SELECT pg_read_file('/etc/passwd')")).toBe("42501");
  });

  it("у транзакції організації видно лише її дані, а журнали та чеки не змінити і після повернення до початкової ролі", async () => {
    await limited.query("BEGIN");
    await limited.query("SELECT set_config('role', 'stockflow_app', true), set_config('app.tenant_id', $1, true)", [
      mine.tenantId,
    ]);
    const { rows } = await limited.query<{ tenant_id: string }>("SELECT DISTINCT tenant_id FROM sales");
    expect(rows).toEqual([{ tenant_id: mine.tenantId }]);
    await limited.query("SAVEPOINT s");
    expect(await refusal("UPDATE stock_movements SET quantity = 0")).toBe("42501");
    await limited.query("ROLLBACK TO s");
    expect(await refusal("SELECT * FROM sessions")).toBe("42501");
    await limited.query("ROLLBACK TO s");
    await limited.query("RESET ROLE");
    expect(await refusal("DELETE FROM sales")).toBe("42501");
    await limited.query("ROLLBACK");
  });

  it("повторне розгортання оновлює пароль, а помилкові адреси зупиняють його з поясненням", async () => {
    expect(migrate(withLogin(LOGIN, "novyi-parol"))).toMatchObject({ status: 0 });
    await expect(connect(withLogin(LOGIN, PASSWORD))).rejects.toMatchObject({ code: "28P01" });
    await (await connect(withLogin(LOGIN, "novyi-parol"))).end();

    const admin = await connect(TEST_DATABASE_URL);
    try {
      await admin.query(`ALTER ROLE ${LOGIN} CREATEDB`);
      expect(migrate(withLogin(LOGIN, "inshyi-parol"))).toMatchObject({
        status: 1,
        output: expect.stringContaining("права адміністратора"),
      });
      await admin.query(`ALTER ROLE ${LOGIN} NOCREATEDB`);
    } finally {
      await admin.end();
    }
    const other = migrate(withLogin(LOGIN, "novyi-parol", "postgres"));
    expect(other).toMatchObject({ status: 1, output: expect.stringContaining("вказують на різні бази") });
    expect(other.output).not.toContain("novyi-parol");
    // Той самий логін в обох змінних: окремий обліковий запис не потрібен, нічого не змінюється.
    expect(migrate(TEST_DATABASE_URL)).toMatchObject({
      status: 0,
      output: expect.not.stringContaining("мінімальні права"),
    });
  });
});
