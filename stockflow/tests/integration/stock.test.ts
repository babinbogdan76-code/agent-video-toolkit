import { describe, expect, it } from "vitest";
import { stockOperationSchema } from "@/lib/schemas/stock";
import { db } from "@/server/db/client";
import { runDailyMaintenance } from "@/server/services/maintenance";
import { checkIntegrity, createWarehouse, rebuildBalances, removeWarehouse } from "@/server/services/settings";
import { stockOperation } from "@/server/services/stock";
import { listMovements, listStock, stockTotals } from "@/server/repositories/stock";
import { addMember, addProduct, createOrg, defaultWarehouse, inTenant, key, sell, stockOf } from "./support/factory";

const operation = (values: unknown) => stockOperationSchema.parse(values);

describe("складські операції", () => {
  it("надходження, списання та коригування змінюють залишок і лишають повний слід у журналі", async () => {
    const ctx = await createOrg();
    const warehouseId = await defaultWarehouse(ctx);
    const { variantId } = await addProduct(ctx, { quantity: "10", cost: "60" });
    await stockOperation(
      ctx,
      operation({
        type: "RECEIPT",
        warehouseId,
        reason: "Знайшли на полиці",
        items: [{ variantId, quantity: "5", unitCost: "90" }],
      }),
      key(),
    );
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "15", cost: "1050" }); // 600 + 450
    await stockOperation(
      ctx,
      operation({ type: "WRITE_OFF", warehouseId, reason: "Розбито", items: [{ variantId, quantity: "3" }] }),
      key(),
    );
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "12", cost: "840" }); // середня 70
    await stockOperation(
      ctx,
      operation({
        type: "ADJUSTMENT",
        warehouseId,
        reason: "Помилка введення",
        items: [{ variantId, actualQuantity: "10" }],
      }),
      key(),
    );
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "10", cost: "700" });

    const { items } = await inTenant(ctx, (tx) => listMovements(tx, ctx, { q: "" }));
    expect(items.map((m) => [m.type, m.quantity, m.quantity_before, m.quantity_after, m.reason])).toEqual([
      ["ADJUSTMENT", "-2", "12", "10", "Помилка введення"],
      ["WRITE_OFF", "-3", "15", "12", "Розбито"],
      ["RECEIPT", "5", "10", "15", "Знайшли на полиці"],
      ["RECEIPT", "10", "0", "10", "Початковий залишок"],
    ]);
    expect(
      items.every((m) => m.user_name === "Власник" && m.warehouse_name === "Основний склад" && m.occurred_at && m.id),
    ).toBe(true);
    const report = await checkIntegrity(ctx);
    expect(report).toMatchObject({ stock: [], layers: 0, saleTotals: 0, salePayments: 0, returnPayments: 0 });
    expect(report.counts.movements).toBe(4);
  });

  it("переміщення зберігає кількість і вартість разом", async () => {
    const ctx = await createOrg();
    const from = await defaultWarehouse(ctx);
    const to = (await createWarehouse(ctx, { name: "Магазин", address: null })).id;
    const { variantId } = await addProduct(ctx, { quantity: "7", cost: "33.3333" });
    await stockOperation(
      ctx,
      operation({ type: "TRANSFER", warehouseId: from, toWarehouseId: to, items: [{ variantId, quantity: "3" }] }),
      key(),
    );
    const [a, b, all] = await Promise.all([
      stockOf(ctx, variantId, from),
      stockOf(ctx, variantId, to),
      stockOf(ctx, variantId),
    ]);
    expect([a.quantity, b.quantity]).toEqual(["4", "3"]);
    expect(all).toEqual({ quantity: "7", cost: "233.3331" });
    await expect(
      stockOperation(
        ctx,
        operation({ type: "TRANSFER", warehouseId: from, toWarehouseId: to, items: [{ variantId, quantity: "5" }] }),
        key(),
      ),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });
    expect(await stockOf(ctx, variantId, from)).toEqual(a);
    await expect(removeWarehouse(ctx, to)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("зустрічні переміщення не блокують одне одного назавжди", async () => {
    const ctx = await createOrg();
    const a = await defaultWarehouse(ctx);
    const b = (await createWarehouse(ctx, { name: "Другий", address: null })).id;
    const products = await Promise.all(Array.from({ length: 4 }, () => addProduct(ctx, { quantity: "50" })));
    await stockOperation(
      ctx,
      operation({
        type: "TRANSFER",
        warehouseId: a,
        toWarehouseId: b,
        items: products.map((p) => ({ variantId: p.variantId, quantity: "25" })),
      }),
      key(),
    );
    const items = products.map((p) => ({ variantId: p.variantId, quantity: "1" }));
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        stockOperation(
          ctx,
          operation({
            type: "TRANSFER",
            warehouseId: i % 2 ? a : b,
            toWarehouseId: i % 2 ? b : a,
            items: i % 3 ? items : [...items].reverse(),
          }),
          key(),
        ),
      ),
    );
    for (const product of products) expect(await stockOf(ctx, product.variantId, a)).toMatchObject({ quantity: "25" });
    expect((await checkIntegrity(ctx)).stock).toEqual([]);
  });

  it("не дозволяє списати більше, ніж є, і пояснює, чого бракує", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { name: "Кабель", quantity: "2" });
    const attempt = stockOperation(
      ctx,
      operation({
        type: "WRITE_OFF",
        warehouseId: await defaultWarehouse(ctx),
        reason: "Брак",
        items: [{ variantId, quantity: "3" }],
      }),
      key(),
    );
    await expect(attempt).rejects.toMatchObject({
      code: "INSUFFICIENT_STOCK",
      message: expect.stringContaining("«Кабель»: є 2"),
    });
    expect((await stockOf(ctx, variantId)).quantity).toBe("2");
  });

  it("дробова кількість дозволена лише для вагового товару", async () => {
    const ctx = await createOrg();
    const warehouseId = await defaultWarehouse(ctx);
    const pieces = await addProduct(ctx, { quantity: "5" });
    const weight = await addProduct(ctx, { quantity: "5", unit: "KG" });
    const writeOff = (variantId: string) =>
      stockOperation(
        ctx,
        operation({ type: "WRITE_OFF", warehouseId, reason: "Тест", items: [{ variantId, quantity: "0,5" }] }),
        key(),
      );
    await expect(writeOff(pieces.variantId)).rejects.toMatchObject({ code: "VALIDATION" });
    await writeOff(weight.variantId);
    expect((await stockOf(ctx, weight.variantId)).quantity).toBe("4.5");
  });

  it("журнал рухів неможливо змінити або видалити навіть напряму в базі", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "1" });
    await expect(
      db().$executeRaw`UPDATE stock_movements SET quantity = 5 WHERE variant_id = ${variantId}::uuid`,
    ).rejects.toThrow();
    await expect(db().$executeRaw`DELETE FROM stock_movements WHERE variant_id = ${variantId}::uuid`).rejects.toThrow();
    await expect(db().$executeRaw`DELETE FROM audit_logs WHERE tenant_id = ${ctx.tenantId}::uuid`).rejects.toThrow();
    await expect(inTenant(ctx, (tx) => tx.$executeRaw`UPDATE stock_movements SET reason = 'x'`)).rejects.toThrow();
  });

  it("перевірка обліку знаходить зіпсований залишок, а відновлення бере його з журналу", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { name: "Зіпсований", quantity: "8", cost: "10" });
    await db().$executeRaw`UPDATE stock_balances SET quantity = 99 WHERE variant_id = ${variantId}::uuid`;
    const broken = await checkIntegrity(ctx);
    expect(broken.stock).toHaveLength(1);
    expect(broken.stock[0]).toMatchObject({ name: "Зіпсований", balance_quantity: "99", journal_quantity: "8" });
    // Щоденна звірка сама повідомляє про розбіжність, один раз на добу.
    await runDailyMaintenance(ctx);
    const alerts = () =>
      db().notification.findMany({
        where: { tenantId: ctx.tenantId, type: "SYSTEM" },
        select: { severity: true, link: true },
      });
    expect(await alerts()).toEqual([{ severity: "CRITICAL", link: "/settings/integrity" }]);
    await db().settings.update({ where: { tenantId: ctx.tenantId }, data: { lastMaintenanceAt: null } });
    await runDailyMaintenance(ctx);
    expect(await alerts()).toHaveLength(1);
    await expect(rebuildBalances(await addMember(ctx, "ADMIN"))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await rebuildBalances(ctx)).toEqual({ fixed: 1 });
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "8", cost: "80" });
    expect((await checkIntegrity(ctx)).stock).toEqual([]);
  });

  it("підсумки складу збігаються зі списком залишків", async () => {
    const ctx = await createOrg();
    await addProduct(ctx, { quantity: "10", cost: "60", price: "100", minStock: "3" });
    await addProduct(ctx, { quantity: "2", cost: "50", price: "80", minStock: "5" });
    const out = await addProduct(ctx, { quantity: "1", cost: "20", price: "30" });
    await sell(ctx, [{ variantId: out.variantId, quantity: "1" }], "30");
    const [totals, low, none, all] = await inTenant(ctx, async (tx) => [
      await stockTotals(tx, ctx),
      await listStock(tx, ctx, { q: "", stock: "low", sort: "name", page: 1 }),
      await listStock(tx, ctx, { q: "", stock: "out", sort: "name", page: 1 }),
      await listStock(tx, ctx, { q: "", stock: "all", sort: "costDesc", page: 1 }),
    ]);
    expect(totals).toEqual({
      products: 3,
      units: "12",
      low: 1,
      out: 1,
      negative: 0,
      cost: "700",
      potential: "1160",
      withoutRate: 0,
    });
    expect([low.total, none.total, all.total]).toEqual([1, 1, 3]);
    expect(all.items.map((item) => item.cost)).toEqual(["600", "100", "0"]);
  });
});
