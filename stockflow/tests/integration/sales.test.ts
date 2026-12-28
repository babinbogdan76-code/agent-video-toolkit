import { describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { listSales, getSale } from "@/server/services/sales";
import { bulkProducts } from "@/server/services/products";
import { checkIntegrity } from "@/server/services/settings";
import { addMember, addProduct, createOrg, inTenant, key, sell, stockOf } from "./support/factory";

describe("продаж", () => {
  it("зменшує залишок, фіксує собівартість і рахує прибуток", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "10", cost: "60", price: "100" });
    const sale = await sell(ctx, [{ variantId, quantity: "3" }], "300");
    expect(sale).toMatchObject({ total: "300", profit: "120", itemsCount: 1, warehouseName: "Основний склад" });
    expect(sale.number).toMatch(/^Ч-\d{5}$/);
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "7", cost: "420" });

    // Нова закупівельна ціна не змінює прибуток уже проведеного чека.
    await db().productVariant.update({ where: { id: variantId }, data: { purchasePrice: 95 } });
    const details = await inTenant(ctx, (tx) => getSale(tx, ctx, sale.id));
    expect(details).toMatchObject({ profit: "120", costTotal: "180" });
    expect(details.items[0]).toMatchObject({ unitPrice: "100", unitCost: "60", returnable: "3" });
    await expect(db().$executeRaw`UPDATE sales SET total = 1 WHERE id = ${sale.id}::uuid`).rejects.toThrow();
  });

  it("рахує знижки на товар і на чек, приймає комбіновану оплату", async () => {
    const ctx = await createOrg();
    const a = await addProduct(ctx, { quantity: "10", cost: "60", price: "100" });
    const b = await addProduct(ctx, { quantity: "10", cost: "10", price: "49.99" });
    const sale = await sell(
      ctx,
      [
        { variantId: a.variantId, quantity: "2", discount: { type: "PERCENT", value: "10" } },
        { variantId: b.variantId, quantity: "1" },
      ],
      "219.99", // 180 + 49,99 - 10
      {
        discount: { type: "AMOUNT", value: "10" },
        payments: [
          { method: "CASH", amount: "100" },
          { method: "CASHLESS", amount: "119.99" },
        ],
        cashReceived: "200",
      },
    );
    expect(sale).toMatchObject({ total: "219.99", discount: "30", change: "100", profit: "89.99" });
    const report = await checkIntegrity(ctx);
    expect([report.saleTotals, report.salePayments]).toEqual([0, 0]);
  });

  it("повтор того самого запиту не створює другого чека", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "5" });
    const operationKey = key();
    const attempts = await Promise.all(
      Array.from({ length: 6 }, () => sell(ctx, [{ variantId, quantity: "1" }], "100", { key: operationKey })),
    );
    expect(new Set(attempts.map((sale) => sale.number)).size).toBe(1);
    expect((await stockOf(ctx, variantId)).quantity).toBe("4");
    expect(await db().sale.count({ where: { tenantId: ctx.tenantId } })).toBe(1);
    // Той самий ключ з іншим вмістом є помилкою, а не повтором.
    await expect(sell(ctx, [{ variantId, quantity: "2" }], "200", { key: operationKey })).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("двоє не продадуть одну останню одиницю", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "1" });
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => sell(ctx, [{ variantId, quantity: "1" }], "100")),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const result of results)
      if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "INSUFFICIENT_STOCK" });
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "0", cost: "0" });
  });

  it("паралельні чеки з тими самими товарами в різному порядку проходять усі, номери без пропусків", async () => {
    const ctx = await createOrg();
    const products = await Promise.all(
      Array.from({ length: 3 }, () => addProduct(ctx, { quantity: "100", price: "10", cost: "4" })),
    );
    const items = products.map((p) => ({ variantId: p.variantId, quantity: "1" }));
    const sales = await Promise.all(
      Array.from({ length: 20 }, (_, i) => sell(ctx, i % 2 ? items : [...items].reverse(), "30")),
    );
    const numbers = sales.map((sale) => Number(sale.number.slice(2))).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    for (const product of products) expect((await stockOf(ctx, product.variantId)).quantity).toBe("80");
    expect((await checkIntegrity(ctx)).stock).toEqual([]);
  });

  it("відхиляє нестачу товару, неправильну оплату та застарілу ціну, нічого не змінюючи", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "2", price: "100" });
    await expect(sell(ctx, [{ variantId, quantity: "3" }], "300")).rejects.toMatchObject({
      code: "INSUFFICIENT_STOCK",
      extra: { details: [{ variantId, available: "2", requested: "3" }] },
    });
    await expect(
      sell(ctx, [{ variantId, quantity: "1" }], "100", { payments: [{ method: "CASH", amount: "90" }] }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(sell(ctx, [{ variantId, quantity: "1" }], "80")).rejects.toMatchObject({ code: "PRICE_CHANGED" });
    await expect(sell(ctx, [{ variantId, quantity: "1" }], "100", { cashReceived: "50" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(sell(ctx, [{ variantId: key(), quantity: "1" }], "100")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await stockOf(ctx, variantId)).quantity).toBe("2");
    expect(await db().sale.count({ where: { tenantId: ctx.tenantId } })).toBe(0);
    expect(await db().idempotencyKey.count({ where: { tenantId: ctx.tenantId, operation: "sale.create" } })).toBe(0);
  });

  it("архівований товар продати не можна", async () => {
    const ctx = await createOrg();
    const { id, variantId } = await addProduct(ctx);
    await bulkProducts(ctx, { action: "archive", ids: [id] });
    await expect(sell(ctx, [{ variantId, quantity: "1" }], "100")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("мінус дозволено лише тоді, коли його ввімкнув власник, а надходження уточнює собівартість", async () => {
    const ctx = await createOrg({ allowNegativeStock: true });
    const { variantId } = await addProduct(ctx, { quantity: "1", cost: "60", price: "100" });
    const sale = await sell(ctx, [{ variantId, quantity: "3" }], "300");
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "-2", cost: "-120" });
    expect(sale.profit).toBe("120");
    // База не пропустить мінус, якщо режим вимкнено.
    await db().settings.update({ where: { tenantId: ctx.tenantId }, data: { allowNegativeStock: false } });
    await expect(sell(ctx, [{ variantId, quantity: "1" }], "100")).rejects.toMatchObject({
      code: "INSUFFICIENT_STOCK",
    });
  });

  it("працівник без дозволів не бачить собівартості й чужих чеків і не дає знижок", async () => {
    const owner = await createOrg();
    const { variantId } = await addProduct(owner, { quantity: "10" });
    const employee = await addMember(owner, "EMPLOYEE");
    const foreign = await sell(owner, [{ variantId, quantity: "1" }], "100");
    const own = await sell(employee, [{ variantId, quantity: "1" }], "100");
    expect(own.profit).toBeNull();
    await expect(
      sell(employee, [{ variantId, quantity: "1" }], "90", { discount: { type: "PERCENT", value: "10" } }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const list = await inTenant(employee, (tx) => listSales(tx, employee, { q: "", page: 1 }));
    expect(list.items.map((sale) => sale.id)).toEqual([own.id]);
    expect(list.items[0]!.profit).toBeNull();
    await expect(inTenant(employee, (tx) => getSale(tx, employee, foreign.id))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const details = await inTenant(employee, (tx) => getSale(tx, employee, own.id));
    expect(details).toMatchObject({ costTotal: null, profit: null });
    expect(details.items[0]).toMatchObject({ unitCost: null, costTotal: null });
  });

  it("історія чеків шукає за номером і товаром, фільтрує за способом оплати", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { name: "Силіконовий чохол", sku: "АВ-12", quantity: "10" });
    const cash = await sell(ctx, [{ variantId, quantity: "1" }], "100", { comment: "Під'їзд 4, дзвонити  Олені" });
    const mixed = await sell(ctx, [{ variantId, quantity: "2" }], "200", {
      payments: [
        { method: "CASH", amount: "50" },
        { method: "CASHLESS", amount: "150" },
      ],
    });
    const find = (query: object) =>
      inTenant(ctx, async (tx) =>
        (await listSales(tx, ctx, { q: "", page: 1, ...query })).items.map((sale) => sale.id),
      );
    expect(await find({})).toEqual([mixed.id, cash.id]);
    expect(await find({ q: cash.number })).toEqual([cash.id]);
    expect(await find({ q: "СИЛІКОН" })).toHaveLength(2);
    // Артикул набрано латиницею, а в товарі він кирилицею; коментар містить апостроф і подвійний пробіл.
    expect(await find({ q: "ab-12" })).toHaveLength(2);
    expect(await find({ q: "підʼїзд 4, дзвонити олені" })).toEqual([cash.id]);
    expect(await find({ q: "%" })).toEqual([]);
    const stored = await db().$queryRaw<{ same: boolean }[]>`
      SELECT search_text = sf_normalize(concat_ws(' ', number, comment, 'Силіконовий чохол', 'АВ-12')) AS same FROM sales WHERE tenant_id = ${ctx.tenantId}::uuid`;
    expect(stored).toEqual([{ same: true }, { same: true }]);
    expect(await find({ method: "MIXED" })).toEqual([mixed.id]);
    expect(await find({ method: "CASHLESS" })).toEqual([mixed.id]);
    expect(await find({ q: "немає такого" })).toEqual([]);
  });
});
