import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createBackup, dailyBackup, listBackups, requestBackup } from "@/server/backup/backups";
import { type Manifest, compareWithManifest, createDump } from "@/server/backup/dump";
import { db } from "@/server/db/client";
import { TEST_DATABASE_URL } from "./support/database";
import { addMember, addProduct, createOrg, sell } from "./support/factory";

const RESTORED_URL = TEST_DATABASE_URL.replace(/\/([^/?]+)_test/, "/$1_restore_test");
const RESTORED = new URL(RESTORED_URL).pathname.slice(1);

/** Сховище в пам'яті, яке можна «вимкнути». */
const files = new Map<string, Buffer>();
let available = true;
let bucket: Server;

const asAdmin = async (sql: string): Promise<void> => {
  const admin = new pg.Client({ connectionString: TEST_DATABASE_URL.replace(/\/[^/?]+_test/, "/postgres") });
  await admin.connect();
  await admin.query(sql).finally(() => admin.end());
};
const inRestored = async <T>(work: (client: pg.Client) => Promise<T>): Promise<T> => {
  const client = new pg.Client({ connectionString: RESTORED_URL });
  await client.connect();
  return work(client).finally(() => client.end());
};
const emptyDatabase = async (): Promise<void> => {
  await asAdmin(`DROP DATABASE IF EXISTS "${RESTORED}" WITH (FORCE)`);
  await asAdmin(`CREATE DATABASE "${RESTORED}"`);
};

describe("резервні копії", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "stockflow-backup-test-"));
  /** Сховище працює в цьому ж процесі, тому чекаємо на сценарій, не блокуючи його. */
  const restore = (source: string): Promise<{ status: number | null; output: string }> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ["scripts/restore.ts", source], {
        env: { ...process.env, RESTORE_DATABASE_URL: RESTORED_URL, BACKUP_DIR: directory },
      });
      let output = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
      child.on("close", (status) => resolve({ status, output }));
    });

  beforeAll(async () => {
    bucket = createServer((request, response) => {
      const key = request.url!.replace("/copies/", "");
      if (!available) return void response.writeHead(503).end();
      if (request.method === "GET")
        return void (files.has(key) ? response.writeHead(200).end(files.get(key)) : response.writeHead(404).end());
      const chunks: Buffer[] = [];
      request
        .on("data", (chunk: Buffer) => chunks.push(chunk))
        .on("end", () => {
          files.set(key, Buffer.concat(chunks));
          response.writeHead(200).end();
        });
    });
    await new Promise<void>((resolve) => bucket.listen(0, "127.0.0.1", resolve));
    Object.assign(process.env, {
      S3_ENDPOINT: `http://127.0.0.1:${(bucket.address() as AddressInfo).port}`,
      S3_BUCKET: "copies",
      S3_ACCESS_KEY_ID: "key",
      S3_SECRET_ACCESS_KEY: "secret",
      S3_FORCE_PATH_STYLE: "true",
    });
  });
  beforeEach(async () => {
    available = true;
    await db().backup.deleteMany();
    await emptyDatabase();
  });
  afterAll(async () => {
    bucket.close();
    await asAdmin(`DROP DATABASE IF EXISTS "${RESTORED}" WITH (FORCE)`);
    rmSync(directory, { recursive: true });
  });

  /** Копією керує власник найпершої організації, а інші тести цієї ж бази створюють свої. */
  const firstOrg = async () => {
    const ctx = await createOrg();
    const oldest = (await db().organization.aggregate({ _min: { createdAt: true } }))._min.createdAt!;
    await db().organization.update({
      where: { id: ctx.tenantId },
      data: { createdAt: new Date(oldest.getTime() - 1_000) },
    });
    return ctx;
  };

  it("копія з кнопки відновлюється у порожню базу з усіма даними, журналами та правами доступу", async () => {
    const ctx = await firstOrg();
    const { variantId } = await addProduct(ctx, { name: "Чашка «Ранок»", price: "150", cost: "60.5", quantity: "10" });
    const sale = await sell(ctx, [{ variantId, quantity: "3", discount: null }], "450");
    const session = await db().session.create({
      data: { userId: ctx.userId, token: "секретний-сеанс", expiresAt: new Date(Date.now() + 60_000) },
      select: { id: true },
    });

    await createBackup(await requestBackup(ctx));
    const { last, items } = await listBackups(ctx);
    expect(items).toMatchObject([{ status: "READY", requestedBy: "Власник", error: null }]);
    expect(last).toEqual({ startedAt: items[0]!.startedAt });
    expect([...files.keys()].sort()).toEqual([
      "backups/latest.json",
      "backups/manual/01.dump",
      "backups/manual/01.json",
    ]);

    // Те, що сталося після копіювання, до копії не належить.
    await sell(ctx, [{ variantId, quantity: "1", discount: null }], "150");
    expect(await restore("latest")).toMatchObject({
      status: 0,
      output: expect.stringContaining("Кожна збігається з оригіналом"),
    });

    await inRestored(async (client) => {
      const { rows: sales } = await client.query(
        "SELECT id, total::text, cost_total::text FROM sales WHERE tenant_id = $1",
        [ctx.tenantId],
      );
      expect(sales).toEqual([{ id: sale.id, total: "450.00", cost_total: "181.5000" }]);
      const { rows: balances } = await client.query("SELECT quantity::text FROM stock_balances WHERE variant_id = $1", [
        variantId,
      ]);
      expect(Number(balances[0].quantity)).toBe(7);
      expect(
        (await client.query("SELECT count(*)::int AS count FROM sessions")).rows[0].count,
        "сеанси не копіюються",
      ).toBe(0);
      // Захист бази теж на місці: журнал незмінний, а роль застосунку без організації не бачить нічого.
      await expect(client.query("UPDATE stock_movements SET reason = 'x'")).rejects.toThrow("незмінним журналом");
      await client.query("SET ROLE stockflow_app");
      expect((await client.query("SELECT count(*)::int AS count FROM sales")).rows[0].count).toBe(0);
      await client.query("SELECT set_config('app.tenant_id', $1, false)", [ctx.tenantId]);
      expect((await client.query("SELECT count(*)::int AS count FROM sales")).rows[0].count).toBe(1);
      await expect(client.query("SELECT * FROM backups")).rejects.toThrow("permission denied");
    });
    await db().session.delete({ where: { id: session.id } });
  });

  it("пошкоджена копія та непорожня база відхиляються, підміна даних помічається", async () => {
    const file = path.join(directory, "copy.dump");
    const manifest: Manifest = await createDump(TEST_DATABASE_URL, file);
    writeFileSync(path.join(directory, "copy.json"), JSON.stringify(manifest));

    const damaged = path.join(directory, "damaged.dump");
    const bytes = readFileSync(file);
    bytes[Math.floor(bytes.length / 2)]! ^= 1;
    writeFileSync(damaged, bytes);
    copyFileSync(path.join(directory, "copy.json"), path.join(directory, "damaged.json"));
    expect(await restore(damaged)).toMatchObject({ status: 1, output: expect.stringContaining("пошкоджено") });

    expect(await restore(file)).toMatchObject({ status: 0 });
    expect(await restore(file)).toMatchObject({ status: 1, output: expect.stringContaining("не порожня") });

    await inRestored(async (client) => {
      expect(await compareWithManifest(client, manifest)).toEqual([]);
      await client.query(
        "UPDATE organizations SET name = 'Підмінено' WHERE id = (SELECT id FROM organizations LIMIT 1)",
      );
      await client.query("DROP TRIGGER audit_logs_immutable ON audit_logs");
      await client.query("DELETE FROM audit_logs WHERE id = (SELECT id FROM audit_logs LIMIT 1)");
      const problems = await compareWithManifest(client, manifest);
      expect(problems).toHaveLength(3);
      expect(problems).toContain("Таблиця organizations: кількість рядків збігається, але вміст відрізняється");
      expect(problems).toContain(
        `Таблиця audit_logs: у копії ${manifest.tables.audit_logs!.rows}, відновлено ${manifest.tables.audit_logs!.rows - 1}`,
      );
      expect(problems.at(-1)).toContain("(triggers)");
    });
  });

  it("щоденна копія одна на добу, перша в місяці зберігається на рік, а невдала повторюється за годину", async () => {
    files.clear();
    const at = (time: string) => new Date(`2031-05-${time}Z`);
    const attempts = () =>
      db().backup.findMany({ orderBy: { startedAt: "asc" }, select: { storageKey: true, status: true, error: true } });
    // Час початку записує база, тому тест переносить його у потрібний день сам.
    const daily = async (now: Date): Promise<void> => {
      const known = await db().backup.findMany({ select: { id: true } });
      await dailyBackup(now);
      await db().backup.updateMany({ where: { id: { notIn: known.map(({ id }) => id) } }, data: { startedAt: now } });
    };
    await daily(at("07T06:00:00"));
    await daily(at("07T06:05:00"));
    await daily(at("07T15:00:00"));
    expect(await attempts()).toEqual([{ storageKey: "backups/daily/07", status: "READY", error: null }]);
    expect([...files.keys()].filter((key) => key.endsWith(".dump")).sort()).toEqual([
      "backups/daily/07.dump",
      expect.stringMatching(/^backups\/monthly\/\d\d\.dump$/),
    ]);

    available = false;
    await daily(at("08T06:00:00"));
    await daily(at("08T06:30:00"));
    expect(await attempts()).toHaveLength(2);
    expect((await attempts())[1]).toMatchObject({
      storageKey: "backups/daily/08",
      status: "FAILED",
      error: expect.stringContaining("Сховище файлів недоступне"),
    });
    available = true;
    await daily(at("08T07:30:00"));
    expect((await attempts()).map(({ status }) => status)).toEqual(["READY", "FAILED", "READY"]);
  });

  it("дві копії одночасно не створюються, а перервана перезапуском не блокує наступну", async () => {
    const ctx = await firstOrg();
    const id = await requestBackup(ctx);
    await expect(requestBackup(ctx)).rejects.toMatchObject({ code: "CONFLICT" });
    await db().backup.update({ where: { id }, data: { startedAt: new Date(Date.now() - 31 * 60_000) } });
    expect((await listBackups(ctx)).items[0]).toMatchObject({ status: "FAILED" });
    await requestBackup(ctx);
    expect(await db().backup.findUnique({ where: { id }, select: { status: true, error: true } })).toEqual({
      status: "FAILED",
      error: "Копіювання перервав перезапуск сервера.",
    });
  });

  it("копіями керує лише власник найпершої організації, бо вони містять дані всіх", async () => {
    const first = await firstOrg();
    const admin = await addMember(first, "ADMIN");
    const stranger = await createOrg();
    for (const ctx of [admin, stranger]) {
      await expect(listBackups(ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(requestBackup(ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(await listBackups(first)).toMatchObject({ configured: true, items: [] });
  });
});
