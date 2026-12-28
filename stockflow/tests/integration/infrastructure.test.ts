import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { PrismaPg } from "@prisma/adapter-pg";
import { describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { db } from "@/server/db/client";
import { toAppError } from "@/server/errors";
import { once } from "@/server/idempotency";
import { consumeRateLimit, resetRateLimit } from "@/server/rate-limit";
import { listAudit } from "@/server/repositories/audit";
import { updateRates } from "@/server/services/rates";
import { TEST_DATABASE_URL } from "./support/database";
import { addProduct, createOrg, inTenant, key } from "./support/factory";

const failureOf = async (work: Promise<unknown>) =>
  toAppError(
    await work.then(
      () => new Error("помилки не було"),
      (error: unknown) => error,
    ),
  );

describe("інфраструктура", () => {
  it("схема Prisma і міграції описують ту саму базу", async () => {
    const args = [
      "prisma",
      "migrate",
      "diff",
      "--from-config-datasource",
      "--to-schema",
      "prisma/schema.prisma",
      "--exit-code",
    ];
    const diff = await promisify(execFile)("npx", args, {
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL, MIGRATION_DATABASE_URL: "" },
    }).catch(({ code, stdout, stderr }: { code: number; stdout: string; stderr: string }) => ({
      code,
      stdout,
      stderr,
    }));
    expect(diff, diff.stdout).not.toHaveProperty("code");
  }, 30_000);

  it("недоступна база дає зрозумілу відповідь без технічних подробиць", async () => {
    const client = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: "postgresql://user:sekret@127.0.0.1:1/none",
        connectionTimeoutMillis: 500,
      }),
    });
    const error = await failureOf(client.organization.findFirst());
    expect(error).toMatchObject({ code: "UNAVAILABLE", status: 503 });
    expect(error.message).not.toMatch(/sekret|127\.0\.0\.1|prisma/i);
    await client.$disconnect();
  });

  it("обірване під час операції з'єднання відкочує всі зміни", async () => {
    const ctx = await createOrg();
    const operationKey = key();
    const broken = inTenant(ctx, (tx) =>
      once(tx, ctx, { key: operationKey, operation: "test", request: {} }, async () => {
        await tx.supplier.create({ data: { tenantId: ctx.tenantId, name: "Не має зберегтися" } });
        const [{ pid }] = (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`) as [{ pid: number }];
        await db().$executeRaw`SELECT pg_terminate_backend(${pid}::int)`;
        await tx.supplier.create({ data: { tenantId: ctx.tenantId, name: "Після обриву" } });
      }),
    );
    expect(await failureOf(broken)).toMatchObject({ code: "UNAVAILABLE" });
    expect(await db().supplier.count({ where: { tenantId: ctx.tenantId } })).toBe(0);
    expect(await db().idempotencyKey.count({ where: { tenantId: ctx.tenantId, key: operationKey } })).toBe(0);
    // Повтор тим самим ключем після відновлення з'єднання виконує операцію.
    await inTenant(ctx, (tx) =>
      once(tx, ctx, { key: operationKey, operation: "test", request: {} }, () =>
        tx.supplier.create({ data: { tenantId: ctx.tenantId, name: "Збережено" } }),
      ),
    );
    expect(await db().supplier.count({ where: { tenantId: ctx.tenantId } })).toBe(1);
  });

  it("помилки бази перетворюються на зрозумілі, невідомі не розкриваються", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "1" });
    expect(
      await failureOf(db().$executeRaw`UPDATE stock_balances SET quantity = -5 WHERE variant_id = ${variantId}::uuid`),
    ).toMatchObject({ code: "INSUFFICIENT_STOCK" });
    expect(
      await failureOf(db().$executeRaw`DELETE FROM warehouses WHERE tenant_id = ${ctx.tenantId}::uuid`),
    ).toMatchObject({ code: "CONFLICT" });
    const unknown = await failureOf(db().$queryRaw`SELECT * FROM no_such_table`);
    expect(unknown).toMatchObject({ code: "INTERNAL", status: 500 });
    expect(unknown.message).not.toContain("no_such_table");
  });

  it("зайнятий рядок не чекає вічно: користувач отримує пропозицію повторити", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "1" });
    const slow = inTenant(ctx, (tx) =>
      tx.$executeRaw`UPDATE stock_balances SET updated_at = now() WHERE variant_id = ${variantId}::uuid`.then(
        () => tx.$queryRaw`SELECT 1 AS ok FROM pg_sleep(1)`,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    const blocked = inTenant(ctx, async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', '200ms', true)`;
      return tx.$executeRaw`UPDATE stock_balances SET updated_at = now() WHERE variant_id = ${variantId}::uuid`;
    });
    expect(await failureOf(blocked)).toMatchObject({
      code: "UNAVAILABLE",
      message: expect.stringContaining("інший працівник"),
    });
    await slow;
  });

  it("обмеження частоти рахує паралельні запити точно", async () => {
    const rule = { name: `test:${randomUUID()}`, limit: 5, windowSeconds: 60 };
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => consumeRateLimit(rule, "клієнт")));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    await consumeRateLimit(rule, "інший клієнт");
    await resetRateLimit(rule, "клієнт");
    await consumeRateLimit(rule, "клієнт");
  });

  it("журнал дій зберігає, хто, що і коли змінив, та гортається сторінками", async () => {
    const ctx = await createOrg();
    await updateRates(ctx, { USD: "41.5", EUR: null, CNY: "5.8" });
    await updateRates(ctx, { USD: "42", EUR: null, CNY: "5.8" });
    const { items, next } = await inTenant(ctx, (tx) => listAudit(tx, { q: "" }));
    expect(items[0]).toMatchObject({ action: "settings.rates", user: { name: "Власник" } });
    expect(JSON.stringify(items[0]!.changes)).toContain("41.5");
    expect(items.at(-1)).toMatchObject({ action: "organization.create" });
    expect(next).toBeNull();
  });
});
