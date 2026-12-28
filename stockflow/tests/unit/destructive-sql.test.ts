import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { destructiveStatements, isTransactional, splitStatements } from "../../scripts/lib/destructive-sql";

const reasons = (sql: string): string[] => destructiveStatements(sql).map(({ reason }) => reason);

describe("перевірка міграцій", () => {
  it.each([
    'DROP TABLE "sales";',
    "drop table if exists sales, sale_items",
    "ALTER TABLE products DROP COLUMN notes;",
    'ALTER TABLE "products" ADD COLUMN "a" int, DROP "b";',
    "TRUNCATE sales;",
    "DELETE FROM sales WHERE total = 0;",
    "WITH old AS (SELECT id FROM sales) DELETE FROM sales USING old WHERE sales.id = old.id;",
    "UPDATE products SET min_stock = 0;",
    "UPDATE sales s SET note = (SELECT u.name FROM users u WHERE u.id = s.created_by);",
    "WITH x AS (SELECT id FROM users WHERE id > 1) UPDATE sales SET total = 0;",
    'UPDATE "odd (name" SET total = 0;',
    'ALTER TABLE "sales" ALTER COLUMN "total" SET DATA TYPE DECIMAL(10,2);',
    "ALTER TABLE sales ALTER total TYPE numeric(10,2);",
    'ALTER TABLE "sales" RENAME COLUMN "total" TO "sum";',
    "ALTER TYPE \"Role\" RENAME VALUE 'A' TO 'B';",
    "DROP TYPE old_kind CASCADE;",
    "DO $$ BEGIN EXECUTE 'DROP TABLE sales'; END $$;",
    "/* пояснення */ -- ще одне\n DROP\n TABLE sales;",
  ])("зупиняє: %s", (sql) => expect(reasons(sql)).toHaveLength(1));

  it.each([
    'CREATE TABLE "a" ("id" UUID NOT NULL);',
    'ALTER TABLE "a" ADD COLUMN "note" TEXT;',
    'ALTER TABLE "a" DROP CONSTRAINT "a_fkey";',
    'ALTER TABLE "a" ALTER COLUMN "note" DROP NOT NULL;',
    'ALTER TABLE "a" ALTER COLUMN "note" DROP DEFAULT;',
    "UPDATE products SET min_stock = 0 WHERE min_stock IS NULL;",
    "UPDATE sales s SET note = (SELECT u.name FROM users u WHERE u.id = s.created_by) WHERE s.note IS NULL;",
    "DROP INDEX a_idx;",
    "COMMENT ON TABLE a IS 'DROP TABLE a; DELETE FROM a';",
    "-- DROP TABLE a;",
    "CREATE TRIGGER t BEFORE TRUNCATE ON a FOR EACH STATEMENT EXECUTE FUNCTION f();",
    "CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $$ DELETE FROM a $$;",
    'ALTER TABLE "a" ADD COLUMN "drop" TEXT;',
  ])("пропускає: %s", (sql) => expect(reasons(sql)).toEqual([]));

  it("розбирає лапки, вкладені коментарі та тіла функцій", () => {
    const statements = splitStatements(
      "SELECT 'a;b''c'; /* x /* y */ ; */ SELECT $tag$ ; $$ $tag$, \"таб;лиця\"; SELECT $1",
    );
    expect(statements.map(({ text }) => text)).toEqual(["SELECT ''", 'SELECT $$, "таб;лиця"', "SELECT $1"]);
    expect(statements[1]!.bodies).toEqual([" ; $$ "]);
  });

  it("знає, які міграції не можна перевірити у транзакції", () => {
    expect(isTransactional('CREATE TABLE "a" ("id" INT); -- COMMIT;')).toBe(true);
    for (const sql of [
      "CREATE INDEX CONCURRENTLY i ON a (b)",
      "BEGIN; SELECT 1; COMMIT;",
      "ALTER TYPE t ADD VALUE 'NEW'",
    ])
      expect(isTransactional(sql), sql).toBe(false);
  });

  it("міграції самого проєкту даних не видаляють", () => {
    for (const entry of readdirSync("prisma/migrations", { withFileTypes: true }).filter((item) =>
      item.isDirectory(),
    )) {
      expect(
        destructiveStatements(readFileSync(`prisma/migrations/${entry.name}/migration.sql`, "utf8")),
        entry.name,
      ).toEqual([]);
      expect(isTransactional(readFileSync(`prisma/migrations/${entry.name}/migration.sql`, "utf8")), entry.name).toBe(
        true,
      );
    }
  });
});
