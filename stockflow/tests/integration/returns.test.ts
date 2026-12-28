import { describe, expect, it } from "vitest";
import { dec, sum } from "@/lib/decimal";
import { resolvePeriod } from "@/lib/period";
import { db } from "@/server/db/client";
import { cashFlow, profitReport } from "@/server/repositories/reports";
import { listReturns } from "@/server/services/returns";
import { getSale } from "@/server/services/sales";
import { checkIntegrity } from "@/server/services/settings";
import { stockOperation } from "@/server/services/stock";
import { stockOperationSchema } from "@/lib/schemas/stock";
import {
  addMember,
  addProduct,
  createOrg,
  defaultWarehouse,
  giveBack,
  inTenant,
  key,
  sell,
  stockOf,
} from "./support/factory";

type Ctx = Awaited<ReturnType<typeof createOrg>>;
const sale = (ctx: Ctx, id: string) => inTenant(ctx, (tx) => getSale(tx, ctx, id));
const report = (ctx: Ctx) =>
  inTenant(ctx, async (tx) => {
    const period = resolvePeriod({ period: "today" }, ctx.settings.timezone);
    return { profit: await profitReport(tx, ctx, period), cash: await cashFlow(tx, ctx, period) };
  });

describe("повернення", () => {
  it("часткове і повне повернення відновлюють залишок за первісною собівартістю", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "10", cost: "60", price: "100" });
    const sold = await sell(ctx, [{ variantId, quantity: "3" }], "270", { discount: { type: "PERCENT", value: "10" } });
    // Нова партія дорожча: середня собівартість на складі змінилася, але повернення має взяти стару.
    await stockOperation(
      ctx,
      stockOperationSchema.parse({
        type: "RECEIPT",
        warehouseId: await defaultWarehouse(ctx),
        reason: "Партія",
        items: [{ variantId, quantity: "7", unitCost: "120" }],
      }),
      key(),
    );
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "14", cost: "1260" });
    const saleItemId = (await sale(ctx, sold.id)).items[0]!.id;

    const first = await giveBack(ctx, sold.id, {
      reason: "NOT_SUITABLE",
      items: [{ saleItemId, quantity: "1", condition: "RESALABLE" }],
      refunds: [{ method: "CASH", amount: "90" }],
    });
    expect(first).toMatchObject({ total: "90", restocked: 1, damaged: 0 });
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "15", cost: "1320" });
    expect(await sale(ctx, sold.id)).toMatchObject({ status: "PARTIALLY_RETURNED", returnedTotal: "90" });

    await expect(
      giveBack(ctx, sold.id, {
        reason: "OTHER",
        items: [{ saleItemId, quantity: "3", condition: "RESALABLE" }],
        refunds: [{ method: "CASH", amount: "270" }],
      }),
    ).rejects.toThrow("Не можна повернути більше товару");
    await giveBack(ctx, sold.id, {
      reason: "OTHER",
      items: [{ saleItemId, quantity: "2", condition: "RESALABLE" }],
      refunds: [{ method: "CASHLESS", amount: "180" }],
    });
    expect(await sale(ctx, sold.id)).toMatchObject({ status: "RETURNED", returnedTotal: "270" });
    await expect(
      giveBack(ctx, sold.id, {
        reason: "OTHER",
        items: [{ saleItemId, quantity: "1", condition: "RESALABLE" }],
        refunds: [{ method: "CASH", amount: "90" }],
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const { profit, cash } = await report(ctx);
    expect(profit).toMatchObject({
      salesTotal: "270",
      refundsTotal: "270",
      revenue: "0",
      costOfGoods: "0",
      grossProfit: "0",
      netProfit: "0",
    });
    expect(cash).toMatchObject({ incoming: "270", outgoing: "270", net: "0", cash: "180", cashless: "-180" });
    const checks = await checkIntegrity(ctx);
    expect([checks.stock, checks.saleTotals, checks.returnPayments]).toEqual([[], 0, 0]);
  });

  it("повернення по одній одиниці в сумі дає рівно стільки, скільки заплачено", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "3", cost: "33.3333", price: "33.34" });
    const sold = await sell(ctx, [{ variantId, quantity: "3" }], "100", {
      discount: { type: "AMOUNT", value: "0.02" },
    });
    const saleItemId = (await sale(ctx, sold.id)).items[0]!.id;
    const totals: string[] = [];
    for (let i = 0; i < 3; i++) {
      const next = (await sale(ctx, sold.id)).items[0]!;
      const left = dec(next.total).minus(dec(next.returnedTotal));
      const amount =
        i === 2
          ? left.toFixed()
          : dec(100)
              .times(i + 1)
              .div(3)
              .toDecimalPlaces(2)
              .minus(sum(totals))
              .toFixed();
      totals.push(
        (
          await giveBack(ctx, sold.id, {
            reason: "OTHER",
            items: [{ saleItemId, quantity: "1", condition: "RESALABLE" }],
            refunds: [{ method: "CASH", amount }],
          })
        ).total,
      );
    }
    expect(sum(totals).toFixed()).toBe("100");
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "3", cost: "99.9999" });
  });

  it("пошкоджений товар не повертається на склад, його собівартість лишається збитком", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "5", cost: "60", price: "100" });
    const sold = await sell(ctx, [{ variantId, quantity: "2" }], "200");
    const saleItemId = (await sale(ctx, sold.id)).items[0]!.id;
    await giveBack(ctx, sold.id, {
      reason: "DEFECT",
      refunds: [{ method: "CASH", amount: "200" }],
      items: [
        { saleItemId, quantity: "1", condition: "RESALABLE" },
        { saleItemId, quantity: "1", condition: "DEFECTIVE" },
      ],
    });
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "4", cost: "240" });
    expect((await report(ctx)).profit).toMatchObject({
      revenue: "0",
      costOfGoods: "60",
      damagedCost: "60",
      grossProfit: "-60",
    });
    const list = await inTenant(ctx, (tx) => listReturns(tx, ctx, { q: "", page: 1 }));
    expect(list.items[0]).toMatchObject({ sale_number: sold.number, total: "200" });
  });

  it("історія повернень шукає за номерами, коментарем і лише поверненими товарами", async () => {
    const ctx = await createOrg();
    const cup = await addProduct(ctx, { name: "Кружка керамічна", quantity: "5" });
    const plate = await addProduct(ctx, { name: "Тарілка глибока", quantity: "5" });
    const sold = await sell(
      ctx,
      [
        { variantId: cup.variantId, quantity: "1" },
        { variantId: plate.variantId, quantity: "1" },
      ],
      "200",
    );
    const item = (await sale(ctx, sold.id)).items.find(({ variantId }) => variantId === cup.variantId)!;
    const returned = await giveBack(ctx, sold.id, {
      reason: "OTHER",
      comment: "Не той колір",
      items: [{ saleItemId: item.id, quantity: "1", condition: "RESALABLE" }],
      refunds: [{ method: "CASH", amount: "100" }],
    });
    const find = (q: string) =>
      inTenant(ctx, async (tx) => (await listReturns(tx, ctx, { q, page: 1 })).items.map(({ number }) => number));
    for (const q of [returned.number, sold.number, "КЕРАМІЧНА", "не той колір"])
      expect(await find(q), q).toEqual([returned.number]);
    expect(await find("тарілка")).toEqual([]);
  });

  it("обмін на дорожчий товар: повернення, новий чек і доплата однією операцією", async () => {
    const ctx = await createOrg();
    const a = await addProduct(ctx, { quantity: "2", cost: "60", price: "100" });
    const b = await addProduct(ctx, { quantity: "1", cost: "90", price: "150" });
    const sold = await sell(ctx, [{ variantId: a.variantId, quantity: "1" }], "100");
    const saleItemId = (await sale(ctx, sold.id)).items[0]!.id;
    const exchange = (items: { variantId: string; quantity: string }[], expectedTotal: string, payment: string) => ({
      reason: "NOT_SUITABLE" as const,
      items: [{ saleItemId, quantity: "1", condition: "RESALABLE" as const }],
      refunds: [],
      exchange: { items, expectedTotal, payments: [{ method: "CASH" as const, amount: payment }] },
    });
    // Товару на обмін бракує: повернення теж не відбувається.
    await expect(
      giveBack(ctx, sold.id, exchange([{ variantId: b.variantId, quantity: "2" }], "300", "200")),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });
    expect((await sale(ctx, sold.id)).status).toBe("COMPLETED");
    expect(await db().return.count({ where: { tenantId: ctx.tenantId } })).toBe(0);

    const result = await giveBack(ctx, sold.id, exchange([{ variantId: b.variantId, quantity: "1" }], "150", "50"));
    expect(result.exchange?.paid).toBe("50");
    expect(await stockOf(ctx, a.variantId)).toMatchObject({ quantity: "2" });
    expect(await stockOf(ctx, b.variantId)).toMatchObject({ quantity: "0" });
    const { profit, cash } = await report(ctx);
    expect(profit).toMatchObject({
      salesTotal: "250",
      refundsTotal: "100",
      revenue: "150",
      costOfGoods: "90",
      grossProfit: "60",
    });
    expect(cash).toMatchObject({ incoming: "150", outgoing: "0" });
    const checks = await checkIntegrity(ctx);
    expect([checks.stock, checks.salePayments, checks.returnPayments]).toEqual([[], 0, 0]);
  });

  it("обмін на дешевший товар повертає різницю", async () => {
    const ctx = await createOrg();
    const a = await addProduct(ctx, { quantity: "1", price: "100" });
    const b = await addProduct(ctx, { quantity: "1", price: "70" });
    const sold = await sell(ctx, [{ variantId: a.variantId, quantity: "1" }], "100");
    const saleItemId = (await sale(ctx, sold.id)).items[0]!.id;
    await giveBack(ctx, sold.id, {
      reason: "WRONG_ITEM",
      items: [{ saleItemId, quantity: "1", condition: "RESALABLE" }],
      refunds: [{ method: "CASH", amount: "30" }],
      exchange: { items: [{ variantId: b.variantId, quantity: "1" }], expectedTotal: "70", payments: [] },
    });
    expect((await report(ctx)).cash).toMatchObject({ incoming: "100", outgoing: "30", net: "70" });
    expect((await checkIntegrity(ctx)).returnPayments).toBe(0);
  });

  it("ту саму одиницю не повернуть двічі одночасно, повтор запиту безпечний", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { quantity: "1" });
    const sold = await sell(ctx, [{ variantId, quantity: "1" }], "100");
    const saleItemId = (await sale(ctx, sold.id)).items[0]!.id;
    const values = {
      reason: "OTHER" as const,
      items: [{ saleItemId, quantity: "1", condition: "RESALABLE" as const }],
      refunds: [{ method: "CASH" as const, amount: "100" }],
    };
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => giveBack(ctx, sold.id, values)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await stockOf(ctx, variantId)).quantity).toBe("1");

    const next = await sell(ctx, [{ variantId, quantity: "1" }], "100");
    const item = (await sale(ctx, next.id)).items[0]!.id;
    const operationKey = key();
    const same = await Promise.all(
      Array.from({ length: 4 }, () =>
        giveBack(ctx, next.id, { ...values, items: [{ ...values.items[0]!, saleItemId: item }] }, operationKey),
      ),
    );
    expect(new Set(same.map((r) => r.number)).size).toBe(1);
    expect((await stockOf(ctx, variantId)).quantity).toBe("1");
  });

  it("працівник не повертає чужих чеків, а без дозволу не повертає нічого", async () => {
    const owner = await createOrg();
    const { variantId } = await addProduct(owner, { quantity: "5" });
    const sold = await sell(owner, [{ variantId, quantity: "1" }], "100");
    const saleItemId = (await sale(owner, sold.id)).items[0]!.id;
    const values = {
      reason: "OTHER" as const,
      items: [{ saleItemId, quantity: "1", condition: "RESALABLE" as const }],
      refunds: [{ method: "CASH" as const, amount: "100" }],
    };
    await expect(giveBack(await addMember(owner, "EMPLOYEE"), sold.id, values)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      giveBack(owner, sold.id, { ...values, refunds: [{ method: "CASH", amount: "99" }] }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
