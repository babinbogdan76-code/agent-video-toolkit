import { describe, expect, it } from "vitest";
import { sum } from "@/lib/decimal";
import { resolvePeriod } from "@/lib/period";
import { expenseSchema } from "@/lib/schemas/finance";
import { stockOperationSchema } from "@/lib/schemas/stock";
import { db } from "@/server/db/client";
import {
  cashFlow,
  categoryProfit,
  expensesByCategory,
  obligations,
  productProfit,
  profitReport,
  profitSeries,
} from "@/server/repositories/reports";
import { createCategory } from "@/server/services/categories";
import { loadDashboard } from "@/server/services/dashboard";
import {
  createExpense,
  deleteExpense,
  deleteExpenseCategory,
  listExpenseCategories,
  listExpenses,
  payExpense,
  saveExpenseCategory,
  updateExpense,
} from "@/server/services/expenses";
import { getSale } from "@/server/services/sales";
import { switchCostingMethod, checkIntegrity } from "@/server/services/settings";
import { stockOperation } from "@/server/services/stock";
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
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date());
const categoryId = async (ctx: Ctx, name: string) =>
  (await inTenant(ctx, listExpenseCategories)).find((c) => c.name === name)!.id;
const expense = async (ctx: Ctx, category: string, amount: string, paid = true) =>
  createExpense(
    ctx,
    expenseSchema.parse({
      categoryId: await categoryId(ctx, category),
      amount,
      expenseDate: today,
      payment: paid ? { method: "CASHLESS", paidAt: today } : null,
    }),
    key(),
  );
const operate = async (ctx: Ctx, values: object) =>
  stockOperation(
    ctx,
    stockOperationSchema.parse({ warehouseId: await defaultWarehouse(ctx), reason: "Тест", ...values }),
    key(),
  );

describe("фінанси", () => {
  it("виручка, собівартість, витрати й прибуток збігаються з ручним розрахунком у всіх звітах", async () => {
    const ctx = await createOrg();
    const toys = await createCategory(ctx, { name: "Іграшки", parentId: null });
    const cars = await createCategory(ctx, { name: "Машинки", parentId: toys.id });
    const a = await addProduct(ctx, { name: "Кубики", quantity: "10", cost: "60", price: "100", categoryId: toys.id });
    const b = await addProduct(ctx, { name: "Машинка", quantity: "10", cost: "5", price: "40", categoryId: cars.id });
    const sold = await sell(
      ctx,
      [
        { variantId: a.variantId, quantity: "3" },
        { variantId: b.variantId, quantity: "2" },
      ],
      "380",
    ); // собівартість 190
    const line = (await inTenant(ctx, (tx) => getSale(tx, ctx, sold.id))).items.find(
      (item) => item.variantId === a.variantId,
    )!;
    await giveBack(ctx, sold.id, {
      reason: "CHANGED_MIND",
      items: [{ saleItemId: line.id, quantity: "1", condition: "RESALABLE" }],
      refunds: [{ method: "CASH", amount: "100" }],
    });
    await operate(ctx, { type: "WRITE_OFF", items: [{ variantId: a.variantId, quantity: "1" }] });
    await operate(ctx, { type: "ADJUSTMENT", items: [{ variantId: b.variantId, actualQuantity: "7" }] }); // мінус 5, окремим рядком
    await expense(ctx, "Реклама", "50");
    await expense(ctx, "Оренда", "30", false);
    await expense(ctx, "Закупівля", "500");

    const period = resolvePeriod({ period: "7d" }, ctx.settings.timezone);
    const result = await inTenant(ctx, async (tx) => ({
      report: await profitReport(tx, ctx, period),
      series: await profitSeries(tx, ctx, period),
      products: await productProfit(tx, ctx, period, { sort: "profit", limit: 10 }),
      categories: await categoryProfit(tx, ctx, period),
      cash: await cashFlow(tx, ctx, period),
      state: await obligations(tx, ctx),
      expenses: await expensesByCategory(tx, ctx, period),
    }));
    // Виручка 380 - 100 = 280, собівартість 190 - 60 = 130, валовий 150, витрати 80, втрати 60, чистий 10.
    expect(result.report).toMatchObject({
      salesCount: 1,
      returnsCount: 1,
      revenue: "280",
      costOfGoods: "130",
      grossProfit: "150",
      operatingExpenses: "80",
      stockLosses: "60",
      expenses: "140",
      netProfit: "10",
      adjustments: "-5",
      averageCheck: "380",
      margin: "53.57",
      markup: "115.38",
      profitability: "3.57",
    });
    expect(result.series).toHaveLength(7);
    expect(sum(result.series.map((p) => p.revenue)).toFixed()).toBe("280");
    expect(sum(result.series.map((p) => p.grossProfit)).toFixed()).toBe("150");
    expect(sum(result.series.map((p) => p.netProfit)).toFixed()).toBe("10");
    expect(result.products.items.map((p) => [p.name, p.quantity, p.revenue, p.profit])).toEqual([
      ["Кубики", "2", "200", "80"],
      ["Машинка", "2", "80", "70"],
    ]);
    expect(result.categories).toEqual([
      expect.objectContaining({ name: "Іграшки", revenue: "280", cost: "130", profit: "150" }),
    ]);
    expect(result.cash).toMatchObject({
      incoming: "380",
      outgoing: "650",
      net: "-270",
      sales: "380",
      refunds: "100",
      expenses: "550",
    });
    expect(result.state).toMatchObject({ unpaid_expenses: "30", expenses: 1, unpaid: "30" });
    expect(result.expenses.map((e) => [e.name, e.amount, e.is_operating])).toEqual([
      ["Закупівля", "500", false],
      ["Реклама", "50", true],
      ["Оренда", "30", true],
    ]);

    const dashboard = await loadDashboard(ctx, period);
    expect(dashboard.current).toMatchObject({ revenue: "280", profit: { gross: "150", net: "10", expenses: "140" } });
    expect(dashboard.previous).toMatchObject({ revenue: "0", salesCount: 0, averageCheck: null });
    expect(dashboard.popular).toHaveLength(2);
    const manager = await loadDashboard(await addMember(ctx, "MANAGER"), period);
    expect(manager.current).toMatchObject({ revenue: "280", profit: null });
    expect(manager.stock?.cost).toBeNull();
    expect(manager.profitable).toEqual([]);
    expect(manager.series.every((p) => p.netProfit === null)).toBe(true);
    await expect(loadDashboard(await addMember(ctx, "EMPLOYEE"), period)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("зміна оплаченої витрати анулює старий платіж, видалення прибирає її з усіх звітів", async () => {
    const ctx = await createOrg();
    const { id } = await expense(ctx, "Реклама", "100");
    const input = expenseSchema.parse({
      categoryId: await categoryId(ctx, "Реклама"),
      amount: "120",
      expenseDate: today,
      description: "Банер",
      payment: { method: "CASH", paidAt: today },
    });
    await updateExpense(ctx, id, input);
    const payments = await db().payment.findMany({ where: { expenseId: id }, orderBy: { createdAt: "asc" } });
    expect(payments.map((p) => [p.amount.toFixed(), p.method, p.voidedAt !== null])).toEqual([
      ["100", "CASHLESS", true],
      ["120", "CASH", false],
    ]);
    await updateExpense(ctx, id, input); // нічого не змінилося, новий платіж не потрібен
    expect(await db().payment.count({ where: { expenseId: id } })).toBe(2);
    await expect(payExpense(ctx, id, { method: "CASH", paidAt: today }, key())).rejects.toMatchObject({
      code: "CONFLICT",
    });
    const period = resolvePeriod({ period: "today" }, ctx.settings.timezone);
    expect((await inTenant(ctx, (tx) => cashFlow(tx, ctx, period))).outgoing).toBe("120");
    await deleteExpense(ctx, id);
    const after = await inTenant(
      ctx,
      async (tx) =>
        [
          await cashFlow(tx, ctx, period),
          await profitReport(tx, ctx, period),
          await listExpenses(tx, ctx, { q: "", page: 1 }),
        ] as const,
    );
    expect([after[0].outgoing, after[1].operatingExpenses, after[2].count]).toEqual(["0", "0", 0]);
  });

  it("власна категорія: ознака «зменшує прибуток» змінює звіт і лишає слід у журналі, використана категорія не зникає", async () => {
    const ctx = await createOrg();
    const { id } = await saveExpenseCategory(ctx, null, { name: "Навчання", isOperating: true });
    await expense(ctx, "Навчання", "70");
    const period = resolvePeriod({ period: "7d" }, ctx.settings.timezone);
    const net = async () => (await inTenant(ctx, (tx) => profitReport(tx, ctx, period))).netProfit;
    expect(await net()).toBe("-70");
    await saveExpenseCategory(ctx, id, { name: "Навчання", isOperating: false });
    expect(await net()).toBe("0");
    await saveExpenseCategory(ctx, id, { name: "Навчання", isOperating: false });
    await deleteExpenseCategory(ctx, id);
    expect((await db().expenseCategory.findUniqueOrThrow({ where: { id } })).archivedAt).not.toBeNull();
    const log = await db().auditLog.findMany({
      where: { tenantId: ctx.tenantId, entityId: id },
      orderBy: { seq: "asc" },
      select: { action: true, changes: true },
    });
    expect(log).toEqual([
      { action: "expense.category.create", changes: null },
      { action: "expense.category.update", changes: { isOperating: { before: "true", after: "false" } } },
      { action: "expense.category.delete", changes: null },
    ]);
    await expect(
      saveExpenseCategory(ctx, await categoryId(ctx, "Реклама"), { name: "Інша", isOperating: false }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("валютна витрата враховується за своїм курсом", async () => {
    const ctx = await createOrg();
    const input = expenseSchema.parse({
      categoryId: await categoryId(ctx, "Комісії"),
      amount: "10",
      currency: "USD",
      exchangeRate: "41,25",
      expenseDate: today,
      payment: null,
    });
    await createExpense(ctx, input, key());
    const list = await inTenant(ctx, (tx) => listExpenses(tx, ctx, { q: "коміс", page: 1 }));
    expect(list).toMatchObject({ count: 1, total: "412.5", unpaid: "412.5" });
  });
});

describe("собівартість", () => {
  const twoBatches = async (ctx: Ctx) => {
    const { variantId } = await addProduct(ctx, { quantity: "10", cost: "10", price: "50" });
    await operate(ctx, { type: "RECEIPT", items: [{ variantId, quantity: "10", unitCost: "20" }] });
    return variantId;
  };

  it("середньозважена і FIFO дають різну собівартість тих самих партій", async () => {
    const average = await createOrg();
    const a = await twoBatches(average);
    expect((await sell(average, [{ variantId: a, quantity: "15" }], "750")).profit).toBe("525"); // 15 × 15 = 225
    expect(await stockOf(average, a)).toEqual({ quantity: "5", cost: "75" });
    const fifo = await createOrg({ costingMethod: "FIFO" });
    const f = await twoBatches(fifo);
    expect((await sell(fifo, [{ variantId: f, quantity: "15" }], "750")).profit).toBe("550"); // 100 + 5 × 20 = 200
    expect(await stockOf(fifo, f)).toEqual({ quantity: "5", cost: "100" });
    expect(await checkIntegrity(fifo)).toMatchObject({ stock: [], layers: 0 });
  });

  it("метод змінює лише власник, минулі продажі не перераховуються, вартість залишку зберігається", async () => {
    const ctx = await createOrg();
    const variantId = await twoBatches(ctx);
    const sold = await sell(ctx, [{ variantId, quantity: "4" }], "200");
    const before = await stockOf(ctx, variantId);
    await expect(switchCostingMethod(await addMember(ctx, "ADMIN"), "FIFO")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(switchCostingMethod(ctx, "WEIGHTED_AVERAGE")).rejects.toMatchObject({ code: "CONFLICT" });
    await switchCostingMethod(ctx, "FIFO");
    expect(await stockOf(ctx, variantId)).toEqual(before);
    expect((await inTenant(ctx, (tx) => getSale(tx, ctx, sold.id))).costTotal).toBe("60");
    await operate(ctx, { type: "RECEIPT", items: [{ variantId, quantity: "4", unitCost: "100" }] });
    expect((await sell(ctx, [{ variantId, quantity: "17" }], "850")).profit).toBe("510"); // 16 × 15 + 1 × 100 = 340
    expect(await checkIntegrity(ctx)).toMatchObject({ stock: [], layers: 0 });
    await switchCostingMethod(ctx, "WEIGHTED_AVERAGE");
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "3", cost: "300" });
    expect(await checkIntegrity(ctx)).toMatchObject({ stock: [], layers: 0 });
  });

  it("зміна методу під час продажів не розходиться з партіями", async () => {
    const ctx = await createOrg();
    const variantId = await twoBatches(ctx);
    const work: Promise<unknown>[] = Array.from({ length: 10 }, () => sell(ctx, [{ variantId, quantity: "1" }], "50"));
    work.splice(5, 0, switchCostingMethod(ctx, "FIFO"));
    await Promise.all(work);
    expect((await stockOf(ctx, variantId)).quantity).toBe("10");
    expect(await checkIntegrity(ctx)).toMatchObject({ stock: [], layers: 0, saleTotals: 0 });
  });

  it("товар, проданий до надходження, уточнює собівартість без втрати грошей в обліку", async () => {
    const ctx = await createOrg({ allowNegativeStock: true });
    const { variantId } = await addProduct(ctx, { quantity: "1", cost: "10", price: "50" });
    await sell(ctx, [{ variantId, quantity: "3" }], "150"); // 2 одиниці за останньою відомою ціною 10
    await operate(ctx, { type: "RECEIPT", items: [{ variantId, quantity: "5", unitCost: "14" }] });
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "3", cost: "42" });
    const report = await inTenant(ctx, (tx) =>
      profitReport(tx, ctx, resolvePeriod({ period: "today" }, ctx.settings.timezone)),
    );
    // Надійшло на 10 + 70 = 80, на складі 42, отже продане коштувало 38: 30 у чеку і 8 уточнення.
    expect(report).toMatchObject({ costOfGoods: "30", stockLosses: "8", netProfit: "112" });
    expect((await checkIntegrity(ctx)).stock).toEqual([]);
  });
});
