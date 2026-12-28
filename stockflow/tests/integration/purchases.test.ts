import { describe, expect, it } from "vitest";
import { purchaseSchema } from "@/lib/schemas/purchases";
import { obligations, profitReport } from "@/server/repositories/reports";
import { resolvePeriod } from "@/lib/period";
import { listExpenses } from "@/server/services/expenses";
import { listPurchases } from "@/server/repositories/purchases";
import {
  cancelPurchase,
  closePurchase,
  createPurchase,
  deletePurchase,
  getPurchase,
  placePurchase,
  updatePurchase,
  voidPurchasePayment,
} from "@/server/services/purchases";
import { checkIntegrity } from "@/server/services/settings";
import { getSupplier, listSuppliers } from "@/server/services/suppliers";
import { listNotifications } from "@/server/services/notifications";
import { getProduct } from "@/server/services/products";
import {
  addProduct,
  createOrg,
  defaultWarehouse,
  inTenant,
  key,
  orderPurchase,
  payPurchase,
  receive,
  stockOf,
} from "./support/factory";

const details = (ctx: Awaited<ReturnType<typeof createOrg>>, id: string) =>
  inTenant(ctx, (tx) => getPurchase(tx, ctx, id));

describe("закупівлі", () => {
  it("валютна закупівля: доставка розподіляється, залишок росте лише після отримання", async () => {
    const ctx = await createOrg();
    const a = await addProduct(ctx, { name: "Навушники" });
    const b = await addProduct(ctx, { name: "Колонка" });
    // 10 × $2 + 5 × $8 = $60 за курсом 40 = 2400 грн, доставка 600 грн = $15. Повна вартість 3000 грн.
    const purchase = await orderPurchase(ctx, {
      currency: "USD",
      exchangeRate: "40",
      place: false,
      items: [
        { variantId: a.variantId, quantity: "10", unitPrice: "2" },
        { variantId: b.variantId, quantity: "5", unitPrice: "8" },
      ],
      costs: [{ type: "SHIPPING", amount: "600", currency: "UAH", exchangeRate: "1" }],
    });
    expect(purchase).toMatchObject({
      status: "DRAFT",
      subtotal: "60",
      extraTotal: "15",
      total: "75",
      totalBase: "3000",
    });
    expect(purchase.items.map((item) => [item.allocatedCost, item.landedTotal, item.landedUnitCost])).toEqual([
      ["200", "1000", "100"],
      ["400", "2000", "400"],
    ]);
    await expect(receive(ctx, purchase.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await placePurchase(ctx, purchase.id);
    expect((await stockOf(ctx, a.variantId)).quantity).toBe("0");

    await receive(ctx, purchase.id, ["4", null]);
    expect(await stockOf(ctx, a.variantId)).toEqual({ quantity: "4", cost: "400" });
    let current = await details(ctx, purchase.id);
    expect(current).toMatchObject({ status: "PARTIALLY_RECEIVED", receivedBase: "400" });
    // Отримано на 400 з 3000 грн, тобто на $10 із $75: саме стільки винні постачальнику зараз.
    expect(current.balance).toMatchObject({ received: "10", debt: "10", outstanding: "75", paid: "0" });

    await payPurchase(ctx, purchase.id, { amount: "10", currency: "USD", exchangeRate: "41" });
    current = await details(ctx, purchase.id);
    expect(current.balance).toMatchObject({ debt: "0", outstanding: "65", paid: "10" });
    expect(current.payments[0]).toMatchObject({ amountBase: "410", settledAmount: "10" });

    await receive(ctx, purchase.id);
    expect(await stockOf(ctx, a.variantId)).toEqual({ quantity: "10", cost: "1000" });
    expect(await stockOf(ctx, b.variantId)).toEqual({ quantity: "5", cost: "2000" });
    current = await details(ctx, purchase.id);
    expect(current).toMatchObject({ status: "RECEIVED", receivedBase: "3000" });
    expect(current.balance).toMatchObject({ debt: "65", outstanding: "65" });
    expect(current.receipts).toHaveLength(2);
    expect(current.history.map((entry) => entry.summary)).toHaveLength(5);

    const product = await inTenant(ctx, (tx) => getProduct(tx, ctx, a.id));
    expect(product.variants[0]).toMatchObject({ purchasePrice: "2", purchaseCurrency: "USD" });
    const { items } = await listNotifications(ctx, 1, "all");
    expect(items.filter((n) => n.type === "PURCHASE_RECEIVED")).toHaveLength(1);

    await expect(receive(ctx, purchase.id, ["1", null])).rejects.toMatchObject({ code: "CONFLICT" });
    const again = purchaseSchema.parse({
      supplierId: current.supplier.id,
      warehouseId: current.warehouse.id,
      orderDate: "2026-12-01",
      currency: "UAH",
      exchangeRate: "1",
      items: [{ variantId: a.variantId, quantity: "1", unitPrice: "1" }],
    });
    await expect(updatePurchase(ctx, purchase.id, again)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(cancelPurchase(ctx, purchase.id)).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await checkIntegrity(ctx)).stock).toEqual([]);

    const supplier = await inTenant(ctx, (tx) => getSupplier(tx, ctx, current.supplier.id));
    expect(supplier.totals).toEqual([
      {
        currency: "USD",
        purchases: 1,
        total: "75",
        paid: "10",
        debt: "65",
        outstanding: "65",
        total_base: "3000",
        debt_base: "2600",
      },
    ]);
    const list = await inTenant(ctx, (tx) => listSuppliers(tx, ctx, { q: "", archived: false, page: 1 }));
    expect(list.items[0]).toMatchObject({ purchased_base: "3000", debt_base: "2600", purchase_count: 1 });
  });

  it("одну поставку не оприбуткують двічі", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx);
    const purchase = await orderPurchase(ctx, { items: [{ variantId, quantity: "7", unitPrice: "10" }] });
    const attempts = await Promise.allSettled(Array.from({ length: 5 }, () => receive(ctx, purchase.id, ["7"])));
    expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "7", cost: "70" });

    const next = await orderPurchase(ctx, { items: [{ variantId, quantity: "3", unitPrice: "10" }] });
    const operationKey = key();
    await Promise.all(Array.from({ length: 4 }, () => receive(ctx, next.id, ["3"], operationKey)));
    expect((await stockOf(ctx, variantId)).quantity).toBe("10");
  });

  it("часткові отримання в сумі дають точну вартість навіть за незручного поділу", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx);
    const purchase = await orderPurchase(ctx, {
      items: [{ variantId, quantity: "7", unitPrice: "14.2857" }],
      costs: [{ type: "COMMISSION", amount: "0.01", currency: "UAH", exchangeRate: "1" }],
    });
    for (const part of ["1", "2", "1", "3"]) await receive(ctx, purchase.id, [part]);
    const stock = await stockOf(ctx, variantId);
    expect(stock).toEqual({ quantity: "7", cost: purchase.items[0]!.landedTotal });
    expect(stock.cost).toBe("100.01");
  });

  it("завершення з недопоставкою зменшує борг, а доставка недоотриманого стає витратою", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx);
    const purchase = await orderPurchase(ctx, {
      items: [{ variantId, quantity: "10", unitPrice: "100" }],
      costs: [{ type: "SHIPPING", amount: "200", currency: "UAH", exchangeRate: "1" }],
    });
    await receive(ctx, purchase.id, ["4"]);
    expect((await details(ctx, purchase.id)).shortage).toEqual({ total: "600", extrasLost: "120" });
    await closePurchase(ctx, purchase.id, key());
    const closed = await details(ctx, purchase.id);
    expect(closed).toMatchObject({ status: "RECEIVED", total: "600", totalBase: "600" });
    expect(closed.balance).toMatchObject({ debt: "600", outstanding: "600" });
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "4", cost: "480" });
    const period = resolvePeriod({ period: "today" }, ctx.settings.timezone);
    const [report, state, expenses] = await inTenant(ctx, async (tx) => [
      await profitReport(tx, ctx, period),
      await obligations(tx, ctx),
      await listExpenses(tx, ctx, { q: "", page: 1, paid: "no" }),
    ]);
    expect(report.operatingExpenses).toBe("120");
    // Ця доставка вже входить у борг за закупівлею, тому окремою неоплаченою витратою не показується.
    expect(state).toMatchObject({ debt: "600", outstanding: "600", unpaid_expenses: "0", unpaid: "600" });
    expect(expenses.items).toEqual([]);
  });

  it("платежі: не більше боргу, анулювання лишає слід, повернення коштів після скасування", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx);
    const purchase = await orderPurchase(ctx, { items: [{ variantId, quantity: "10", unitPrice: "10" }] });
    await expect(payPurchase(ctx, purchase.id, { amount: "100.01" })).rejects.toMatchObject({ code: "VALIDATION" });
    const mistake = await payPurchase(ctx, purchase.id, { amount: "70" });
    await voidPurchasePayment(ctx, purchase.id, mistake.id);
    const both = await Promise.allSettled([
      payPurchase(ctx, purchase.id, { amount: "60" }),
      payPurchase(ctx, purchase.id, { amount: "60" }),
    ]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await cancelPurchase(ctx, purchase.id);
    await expect(payPurchase(ctx, purchase.id, { amount: "1" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await details(ctx, purchase.id)).balance).toMatchObject({ paid: "60", outstanding: "0", overpaid: "60" });
    await payPurchase(ctx, purchase.id, { amount: "60", direction: "IN" });
    const final = await details(ctx, purchase.id);
    expect(final.balance).toMatchObject({ paid: "0", overpaid: "0" });
    expect(final.payments).toHaveLength(3);
    expect(final.payments.filter((p) => p.voidedAt)).toHaveLength(1);
    expect((await stockOf(ctx, variantId)).quantity).toBe("0");
  });

  it("чернетку можна змінити й видалити, замовлену лише скасувати", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx);
    const draft = await orderPurchase(ctx, { place: false, items: [{ variantId, quantity: "1", unitPrice: "10" }] });
    const changed = purchaseSchema.parse({
      supplierId: draft.supplier.id,
      warehouseId: draft.warehouse.id,
      orderDate: "2026-12-02",
      currency: "UAH",
      exchangeRate: "1",
      items: [{ variantId, quantity: "3", unitPrice: "20" }],
      place: true,
    });
    await updatePurchase(ctx, draft.id, changed);
    expect(await details(ctx, draft.id)).toMatchObject({ status: "ORDERED", total: "60" });
    await expect(deletePurchase(ctx, draft.id)).rejects.toMatchObject({ code: "CONFLICT" });
    const another = await orderPurchase(ctx, { place: false, items: [{ variantId, quantity: "1", unitPrice: "10" }] });
    await deletePurchase(ctx, another.id);
    const active = await inTenant(ctx, (tx) => listPurchases(tx, ctx, { q: "", page: 1, status: "ACTIVE" }));
    expect(active.items.map((item) => item.id)).toEqual([draft.id]);
    expect((await inTenant(ctx, (tx) => listPurchases(tx, ctx, { q: "", page: 1 }))).total).toBe(1);
  });

  it("відхиляє неможливі дані", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx);
    const base = {
      supplierId: key(),
      warehouseId: await defaultWarehouse(ctx),
      orderDate: "2026-12-01",
      currency: "UAH" as const,
      exchangeRate: "1",
      items: [{ variantId, quantity: "1", unitPrice: "1" }],
    };
    await expect(createPurchase(ctx, purchaseSchema.parse(base), key())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(orderPurchase(ctx, { exchangeRate: "2", items: base.items })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(orderPurchase(ctx, { items: [{ variantId, quantity: "1.5", unitPrice: "1" }] })).rejects.toMatchObject(
      { code: "VALIDATION" },
    );
    await expect(
      orderPurchase(ctx, {
        items: base.items,
        allocationMethod: "BY_WEIGHT",
        costs: [{ type: "SHIPPING", amount: "5", currency: "UAH", exchangeRate: "1" }],
      }),
    ).rejects.toThrow(/ваг/);
    expect(purchaseSchema.safeParse({ ...base, items: [] }).success).toBe(false);
    expect(purchaseSchema.safeParse({ ...base, items: [{ variantId, quantity: "-1", unitPrice: "1" }] }).success).toBe(
      false,
    );
  });
});
