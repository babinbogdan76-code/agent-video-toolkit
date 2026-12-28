import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { expect, open, test } from "./support/fixtures";
import { overflow, violations } from "./support/page-checks";
import { DATABASE_URL, STORAGE_PORT } from "./support/server";
import { type Shop, query } from "./support/shop";

const RESTORED_URL = DATABASE_URL.replace(/\/([^/?]+)_e2e/, "/$1_e2e_restore");
const RESTORED = new URL(RESTORED_URL).pathname.slice(1);

/** Копіями керує власник найпершої організації установки. */
const makeFirst = (shop: Shop) =>
  query(
    "UPDATE organizations SET created_at = (SELECT min(created_at) FROM organizations) - interval '1 second' WHERE id = $1",
    [shop.tenantId],
  );

async function inDatabase<T extends pg.QueryResultRow>(url: string, sql: string, values: unknown[] = []): Promise<T[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client
    .query<T>(sql, values)
    .then(({ rows }) => rows)
    .finally(() => client.end());
}

test("власник створює копію бази з телефона, і вона відновлюється в іншу базу", async ({ page, shop }) => {
  const cup = await shop.product({ name: "Чашка" });
  await shop.sell(cup, "2", "300");
  await open(page, "/settings");
  await expect(
    page.getByRole("link", { name: /Резервні копії/ }),
    "інші організації установки розділу не бачать",
  ).toHaveCount(0);
  await makeFirst(shop);
  await page.reload();
  await page.getByRole("link", { name: /Резервні копії/ }).click();
  await expect(page).toHaveURL("/settings/backups");

  // Першу за добу сторінку будь-якого тесту супроводжує щоденна копія. Дочекаємося її, щоб ручна не отримала відмову.
  await expect
    .poll(async () => (await query("SELECT 1 FROM backups WHERE requested_by IS NULL AND status = 'READY'")).length, {
      timeout: 20_000,
    })
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "Створити копію зараз" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Остання копія: сьогодні/ })).toBeVisible({
    timeout: 20_000,
  });
  const mine = page.getByRole("listitem").filter({ hasText: "На запит: Олена Власник" }).first();
  await expect(mine).toContainText("Готова");
  await expect(mine).toContainText(/\d+(,\d+)?\s(КБ|МБ)/);
  expect(await violations(page)).toEqual([]);
  expect(await overflow(page)).toBeNull();
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await open(page, "/settings/backups");
  expect(await violations(page, "dark")).toEqual([]);

  const [row] = await query<{ storage_key: string }>(
    "SELECT storage_key FROM backups b JOIN memberships m ON m.user_id = b.requested_by WHERE m.tenant_id = $1",
    [shop.tenantId],
  );
  const admin = DATABASE_URL.replace(/\/[^/?]+_e2e/, "/postgres");
  const directory = mkdtempSync(path.join(tmpdir(), "stockflow-e2e-backup-"));
  await inDatabase(admin, `DROP DATABASE IF EXISTS "${RESTORED}" WITH (FORCE)`);
  await inDatabase(admin, `CREATE DATABASE "${RESTORED}"`);
  try {
    const output = await new Promise<string>((resolve) => {
      const child = spawn(process.execPath, ["scripts/restore.ts", row!.storage_key.replace("backups/", "")], {
        env: {
          ...process.env,
          RESTORE_DATABASE_URL: RESTORED_URL,
          BACKUP_DIR: directory,
          S3_ENDPOINT: `http://localhost:${STORAGE_PORT}`,
          S3_BUCKET: "e2e-photos",
          S3_ACCESS_KEY_ID: "e2e-access-key",
          S3_SECRET_ACCESS_KEY: "e2e-secret-key",
          S3_FORCE_PATH_STYLE: "true",
        },
      });
      let text = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk: Buffer) => (text += chunk.toString("utf8")));
      child.on("close", () => resolve(text));
    });
    expect(output).toContain("Кожна збігається з оригіналом");
    expect(
      await inDatabase(RESTORED_URL, "SELECT total::text FROM sales WHERE tenant_id = $1", [shop.tenantId]),
    ).toEqual([{ total: "300.00" }]);
  } finally {
    await inDatabase(admin, `DROP DATABASE IF EXISTS "${RESTORED}" WITH (FORCE)`);
    rmSync(directory, { recursive: true });
  }
});
