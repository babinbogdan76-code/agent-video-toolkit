import "server-only";
import type { PurchaseStatus } from "@/generated/prisma/client";
import { type Dec, dec, roundMoney, sum, toPlain } from "@/lib/decimal";
import { type PurchaseTotals, calculatePurchase, receiptCost } from "@/lib/domain/purchase";
import { formatCount, formatMoney, formatQuantity, POSITIONS_FORMS, sentence, variantLabel } from "@/lib/format";
import type { PurchaseInput, PurchasePaymentInput } from "@/lib/schemas/purchases";
import { json } from "@/server/api/json";
import { audit, diffFields } from "@/server/audit";
import { type RequestContext, assertCan } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { conflict, invalid, notFound } from "@/server/errors";
import { once } from "@/server/idempotency";
import { purchaseBalance } from "@/server/repositories/purchases";
import { notify } from "@/server/services/notifications";
import { nextNumber } from "@/server/services/numbers";
import { applyStock, assertQuantityFitsUnit, assertWarehouse } from "@/server/services/stock";

/** Дата без часу зберігається як північ UTC, щоб часовий пояс сервера не зсунув день. */
export const toDate = (value: string): Date => new Date(`${value}T00:00:00.000Z`);

/** Платіж, внесений сьогодні, отримує поточний час, а внесений заднім числом полудень того дня. */
export const paymentTime = (day: string, timezone: string, now = new Date()): Date => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
  if (day > today)
    throw invalid("Дата оплати не може бути в майбутньому.", { paidAt: "Оберіть сьогоднішню або минулу дату" });
  return day === today ? now : new Date(`${day}T12:00:00.000Z`);
};

/** Блокує закупівлю: два працівники не зможуть одночасно отримати ту саму поставку. */
async function lockPurchase(tx: Tx, id: string) {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM purchases WHERE id = ${id}::uuid FOR UPDATE`;
  if (locked.length === 0) throw notFound("Закупівлю");
  return tx.purchase.findUniqueOrThrow({ where: { id }, include: { supplier: { select: { name: true } } } });
}

async function calculate(tx: Tx, ctx: RequestContext, input: PurchaseInput): Promise<PurchaseTotals> {
  const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId }, select: { id: true } });
  if (!supplier) throw notFound("Постачальника");
  await assertWarehouse(tx, input.warehouseId);
  if (input.currency === ctx.settings.baseCurrency && !dec(input.exchangeRate).equals(1)) {
    throw invalid("Для базової валюти курс завжди дорівнює 1.", { exchangeRate: "Має бути 1" });
  }
  const variants = await tx.productVariant.findMany({
    where: { id: { in: input.items.map((item) => item.variantId) } },
    select: { id: true, weightKg: true, product: { select: { name: true, unit: true } } },
  });
  const byId = new Map(variants.map((variant) => [variant.id, variant]));
  for (const item of input.items) {
    const variant = byId.get(item.variantId);
    if (!variant) throw notFound("Товар");
    assertQuantityFitsUnit(item.quantity, variant.product.unit, variant.product.name);
  }
  return calculatePurchase(
    input.items.map((item) => ({
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      weightKg: byId.get(item.variantId)!.weightKg,
    })),
    input.costs.map((cost) => ({
      amount: cost.amount,
      exchangeRate: cost.currency === ctx.settings.baseCurrency ? 1 : cost.exchangeRate,
    })),
    { exchangeRate: input.exchangeRate, allocation: input.allocationMethod },
  );
}

const header = (input: PurchaseInput, totals: PurchaseTotals) => ({
  supplierId: input.supplierId,
  warehouseId: input.warehouseId,
  orderDate: toDate(input.orderDate),
  expectedDate: input.expectedDate ? toDate(input.expectedDate) : null,
  currency: input.currency,
  exchangeRate: input.exchangeRate,
  allocationMethod: input.allocationMethod,
  comment: input.comment,
  subtotal: totals.subtotal.toFixed(),
  extraTotal: totals.extraTotal.toFixed(),
  total: totals.total.toFixed(),
  totalBase: totals.totalBase.toFixed(),
});

async function writeLines(
  tx: Tx,
  ctx: RequestContext,
  purchaseId: string,
  input: PurchaseInput,
  totals: PurchaseTotals,
): Promise<void> {
  await tx.purchaseItem.createMany({
    data: input.items.map((item, index) => ({
      tenantId: ctx.tenantId,
      purchaseId,
      variantId: item.variantId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: totals.lines[index]!.lineTotal.toFixed(),
      allocatedCost: totals.lines[index]!.allocatedCost.toFixed(),
      landedTotal: totals.lines[index]!.landedTotal.toFixed(),
      landedUnitCost: totals.lines[index]!.landedUnitCost.toFixed(),
      sortOrder: index,
    })),
  });
  await tx.purchaseCost.createMany({
    data: input.costs.map((cost, index) => ({
      ...cost,
      tenantId: ctx.tenantId,
      purchaseId,
      sortOrder: index,
      amountBase: totals.costs[index]!.amountBase.toFixed(),
      exchangeRate: cost.currency === ctx.settings.baseCurrency ? "1" : cost.exchangeRate,
    })),
  });
}

export async function createPurchase(ctx: RequestContext, input: PurchaseInput, operationKey: string) {
  assertCan(ctx, "purchases.manage");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: "purchase.create", request: input }, async () => {
      const totals = await calculate(tx, ctx, input);
      const status: PurchaseStatus = input.place ? "ORDERED" : "DRAFT";
      const number = await nextNumber(tx, ctx.tenantId, "PURCHASE");
      const purchase = await tx.purchase.create({
        data: { ...header(input, totals), tenantId: ctx.tenantId, number, status, createdById: ctx.userId },
        select: { id: true },
      });
      await writeLines(tx, ctx, purchase.id, input, totals);
      await audit(tx, ctx, {
        action: "purchase.create",
        entityType: "purchase",
        entityId: purchase.id,
        summary: `Створено закупівлю ${number} на ${formatMoney(totals.total, input.currency)}`,
      });
      return { id: purchase.id, number };
    }),
  );
}

export async function updatePurchase(ctx: RequestContext, id: string, input: PurchaseInput) {
  assertCan(ctx, "purchases.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const before = await lockPurchase(tx, id);
    if (before.status !== "DRAFT" && before.status !== "ORDERED") {
      throw conflict("Після отримання товару ціни й кількість змінити не можна: вони вже стали собівартістю.");
    }
    if (
      before.currency !== input.currency &&
      (await tx.payment.findFirst({ where: { purchaseId: id, voidedAt: null }, select: { id: true } }))
    ) {
      throw invalid("За закупівлею вже є платежі, тому валюту змінити не можна.", {
        currency: "Спочатку анулюйте платежі",
      });
    }
    const totals = await calculate(tx, ctx, input);
    const next = {
      ...header(input, totals),
      status: input.place || before.status === "ORDERED" ? ("ORDERED" as const) : ("DRAFT" as const),
    };
    await tx.purchaseItem.deleteMany({ where: { purchaseId: id } });
    await tx.purchaseCost.deleteMany({ where: { purchaseId: id } });
    await tx.purchase.update({ where: { id }, data: next, select: { id: true } });
    await writeLines(tx, ctx, id, input, totals);
    const changes = diffFields(before, next);
    await audit(tx, ctx, {
      action: "purchase.update",
      entityType: "purchase",
      entityId: id,
      summary: `Змінено закупівлю ${before.number}`,
      changes: changes ?? undefined,
    });
    return { id, number: before.number };
  });
}

export async function updatePurchaseNotes(
  ctx: RequestContext,
  id: string,
  input: { comment: string | null; expectedDate: string | null },
) {
  assertCan(ctx, "purchases.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    await lockPurchase(tx, id);
    await tx.purchase.update({
      where: { id },
      data: { comment: input.comment, expectedDate: input.expectedDate ? toDate(input.expectedDate) : null },
      select: { id: true },
    });
    return { id };
  });
}

export async function placePurchase(ctx: RequestContext, id: string) {
  assertCan(ctx, "purchases.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const purchase = await lockPurchase(tx, id);
    if (purchase.status === "ORDERED") return { id };
    if (purchase.status !== "DRAFT") throw conflict("Замовити можна лише чернетку.");
    await tx.purchase.update({ where: { id }, data: { status: "ORDERED" }, select: { id: true } });
    await audit(tx, ctx, {
      action: "purchase.place",
      entityType: "purchase",
      entityId: id,
      summary: `Закупівлю ${purchase.number} замовлено`,
    });
    return { id };
  });
}

export async function cancelPurchase(ctx: RequestContext, id: string) {
  assertCan(ctx, "purchases.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const purchase = await lockPurchase(tx, id);
    if (purchase.status === "CANCELLED") return { id };
    if (purchase.status !== "DRAFT" && purchase.status !== "ORDERED") {
      throw conflict("Частину товару вже отримано. Замість скасування завершіть закупівлю: недоотримане буде закрито.");
    }
    await tx.purchase.update({
      where: { id },
      data: { status: "CANCELLED", cancelledAt: new Date() },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "purchase.cancel",
      entityType: "purchase",
      entityId: id,
      summary: `Закупівлю ${purchase.number} скасовано`,
    });
    return { id };
  });
}

/** Чернетку, з якою ще нічого не відбулося, можна видалити. Усі інші закупівлі лише скасовуються. */
export async function deletePurchase(ctx: RequestContext, id: string) {
  assertCan(ctx, "purchases.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const purchase = await lockPurchase(tx, id);
    if (purchase.status !== "DRAFT") throw conflict("Видалити можна лише чернетку. Цю закупівлю можна скасувати.");
    if (await tx.payment.findFirst({ where: { purchaseId: id }, select: { id: true } }))
      throw conflict("За чернеткою є платежі, тому її можна лише скасувати.");
    await tx.purchase.delete({ where: { id }, select: { id: true } });
    await audit(tx, ctx, {
      action: "purchase.delete",
      entityType: "purchase",
      entityId: id,
      summary: `Видалено чернетку закупівлі ${purchase.number}`,
    });
    return { ok: true };
  });
}

export async function receivePurchase(
  ctx: RequestContext,
  id: string,
  input: { warehouseId: string; comment: string | null; items: { itemId: string; quantity: string }[] },
  operationKey: string,
) {
  assertCan(ctx, "purchases.receive");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: "purchase.receive", request: { id, ...input } }, async () => {
      const purchase = await lockPurchase(tx, id);
      if (purchase.status !== "ORDERED" && purchase.status !== "PARTIALLY_RECEIVED") {
        throw conflict(
          purchase.status === "DRAFT" ? "Спочатку переведіть чернетку в «Очікується»." : "Цю закупівлю вже завершено.",
        );
      }
      const warehouse = await assertWarehouse(tx, input.warehouseId);
      const items = await tx.purchaseItem.findMany({
        where: { purchaseId: id },
        include: { variant: { select: { product: { select: { name: true, unit: true } } } } },
      });

      const received = input.items.map(({ itemId, quantity }) => {
        const item = items.find((candidate) => candidate.id === itemId);
        if (!item) throw notFound("Рядок закупівлі");
        assertQuantityFitsUnit(quantity, item.variant.product.unit, item.variant.product.name);
        const left = dec(item.quantity).minus(dec(item.receivedQuantity));
        if (dec(quantity).greaterThan(left)) {
          throw invalid(
            sentence(
              `«${item.variant.product.name}»: залишилося отримати ${formatQuantity(left, item.variant.product.unit)}`,
            ),
          );
        }
        return { item, quantity: dec(quantity), cost: receiptCost(item, quantity) };
      });
      const receiptTotal = sum(received.map((line) => line.cost));

      const receipt = await tx.purchaseReceipt.create({
        data: {
          tenantId: ctx.tenantId,
          purchaseId: id,
          warehouseId: warehouse.id,
          totalCost: receiptTotal.toFixed(),
          comment: input.comment,
          createdById: ctx.userId,
        },
        select: { id: true },
      });
      await tx.purchaseReceiptItem.createMany({
        data: received.map(({ item, quantity, cost }) => ({
          tenantId: ctx.tenantId,
          receiptId: receipt.id,
          purchaseItemId: item.id,
          variantId: item.variantId,
          quantity: quantity.toFixed(),
          unitCost: cost.div(quantity).toDecimalPlaces(6).toFixed(),
          totalCost: cost.toFixed(),
        })),
      });
      for (const { item, quantity, cost } of received) {
        await tx.purchaseItem.update({
          where: { id: item.id },
          data: {
            receivedQuantity: dec(item.receivedQuantity).plus(quantity).toFixed(),
            receivedCost: dec(item.receivedCost).plus(cost).toFixed(),
          },
          select: { id: true },
        });
      }
      await applyStock(
        tx,
        ctx,
        { referenceType: "PURCHASE_RECEIPT", referenceId: id, operationId: operationKey },
        received.map(({ item, quantity, cost }) => ({
          warehouseId: warehouse.id,
          variantId: item.variantId,
          type: "RECEIPT",
          quantity,
          cost,
          reason: `Закупівля ${purchase.number}`,
        })),
      );
      await rememberPurchasePrices(
        tx,
        purchase,
        received.map(({ item }) => item),
      );

      const complete = items.every((item) => {
        const now = received.find((line) => line.item.id === item.id)?.quantity ?? dec(0);
        return dec(item.receivedQuantity).plus(now).equals(dec(item.quantity));
      });
      await tx.purchase.update({
        where: { id },
        data: {
          status: complete ? "RECEIVED" : "PARTIALLY_RECEIVED",
          receivedBase: complete
            ? purchase.totalBase
            : roundMoney(sum(items.map((item) => dec(item.receivedCost))).plus(receiptTotal)).toFixed(),
          completedAt: complete ? new Date() : null,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "purchase.receive",
        entityType: "purchase",
        entityId: id,
        summary: `${complete ? "Отримано" : "Частково отримано"} закупівлю ${purchase.number}, склад «${warehouse.name}»: ${formatCount(received.length, POSITIONS_FORMS)}`,
      });
      if (complete) await notifyReceived(tx, ctx, purchase);
      return { id, receiptId: receipt.id, status: complete ? ("RECEIVED" as const) : ("PARTIALLY_RECEIVED" as const) };
    }),
  );
}

/** Остання ціна постачальника стає закупівельною ціною картки. Історичні чеки це не змінює. */
async function rememberPurchasePrices(
  tx: Tx,
  purchase: { currency: string },
  items: { variantId: string; unitPrice: { toString(): string } }[],
): Promise<void> {
  for (const item of items) {
    await tx.productVariant.update({
      where: { id: item.variantId },
      data: { purchasePrice: toPlain(item.unitPrice), purchaseCurrency: purchase.currency as "UAH" },
      select: { id: true },
    });
  }
}

const notifyReceived = (
  tx: Tx,
  ctx: RequestContext,
  purchase: { id: string; number: string; supplier: { name: string } },
): Promise<void> =>
  notify(tx, ctx, [
    {
      type: "PURCHASE_RECEIVED",
      severity: "INFO",
      title: "Закупівлю завершено",
      body: `${purchase.number}, ${purchase.supplier.name}: увесь товар на складі.`,
      link: `/purchases/${purchase.id}`,
      permission: "purchases.view",
      key: `purchase:${purchase.id}`,
    },
  ]);

/** Що станеться, якщо завершити закупівлю з недопоставкою: показується перед підтвердженням. */
function shortageOf(
  items: {
    quantity: unknown;
    receivedQuantity: unknown;
    unitPrice: unknown;
    allocatedCost: unknown;
    lineTotal: unknown;
  }[],
) {
  let goods: Dec = dec(0);
  let extras: Dec = dec(0);
  for (const raw of items) {
    const item = raw as Record<keyof typeof raw, { toString(): string }>;
    const ordered = dec(item.quantity);
    const got = dec(item.receivedQuantity);
    goods = goods.plus(got.equals(ordered) ? dec(item.lineTotal) : roundMoney(got.times(dec(item.unitPrice))));
    extras = extras.plus(dec(item.allocatedCost).times(ordered.minus(got)).div(ordered));
  }
  return { goods, extrasLost: roundMoney(extras) };
}

/**
 * Завершення закупівлі з недопоставкою. Постачальнику винні лише за отриманий товар, а доставка й комісії,
 * що припадали на недоотримані одиниці, стають операційною витратою: інакше ці гроші зникли б з обліку.
 */
export async function closePurchase(ctx: RequestContext, id: string, operationKey: string) {
  assertCan(ctx, "purchases.manage");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: "purchase.close", request: { id } }, async () => {
      const purchase = await lockPurchase(tx, id);
      if (purchase.status !== "PARTIALLY_RECEIVED")
        throw conflict("Завершити з недопоставкою можна лише частково отриману закупівлю.");
      const items = await tx.purchaseItem.findMany({ where: { purchaseId: id } });
      const { goods, extrasLost } = shortageOf(items);
      const receivedBase = roundMoney(sum(items.map((item) => item.receivedCost)));

      if (extrasLost.greaterThan(0)) {
        const category = await tx.expenseCategory.findFirst({ where: { key: "SHIPPING" }, select: { id: true } });
        await tx.expense.create({
          data: {
            tenantId: ctx.tenantId,
            categoryId: category!.id,
            amount: extrasLost.toFixed(),
            currency: ctx.settings.baseCurrency,
            exchangeRate: 1,
            amountBase: extrasLost.toFixed(),
            expenseDate: toDate(
              new Intl.DateTimeFormat("en-CA", { timeZone: ctx.settings.timezone }).format(new Date()),
            ),
            description: `Додаткові витрати на недоотриманий товар, закупівля ${purchase.number}`,
            supplierId: purchase.supplierId,
            purchaseId: id,
            createdById: ctx.userId,
          },
          select: { id: true },
        });
      }
      const total = goods.plus(dec(purchase.extraTotal));
      await tx.purchase.update({
        where: { id },
        data: {
          status: "RECEIVED",
          completedAt: new Date(),
          subtotal: goods.toFixed(),
          total: total.toFixed(),
          totalBase: receivedBase.plus(extrasLost).toFixed(),
          receivedBase: receivedBase.plus(extrasLost).toFixed(),
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "purchase.close",
        entityType: "purchase",
        entityId: id,
        summary: `Закупівлю ${purchase.number} завершено з недопоставкою, до сплати ${formatMoney(total, purchase.currency)}`,
        changes: {
          total: { before: toPlain(purchase.total), after: total.toFixed() },
          extrasToExpenses: extrasLost.toFixed(),
        },
      });
      await notifyReceived(tx, ctx, purchase);
      return { id };
    }),
  );
}

export async function addPurchasePayment(
  ctx: RequestContext,
  id: string,
  input: PurchasePaymentInput,
  operationKey: string,
) {
  assertCan(ctx, "purchases.pay");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: "purchase.pay", request: { id, ...input } }, async () => {
      const purchase = await lockPurchase(tx, id);
      if (purchase.status === "DRAFT") throw conflict("Спочатку переведіть чернетку в «Очікується».");
      const isBase = input.currency === ctx.settings.baseCurrency;
      if (isBase && !dec(input.exchangeRate).equals(1))
        throw invalid("Для базової валюти курс завжди дорівнює 1.", { exchangeRate: "Має бути 1" });
      const amountBase = roundMoney(dec(input.amount).times(dec(input.exchangeRate)));
      const settled =
        input.currency === purchase.currency
          ? dec(input.amount)
          : dec(input.settledAmount ?? roundMoney(amountBase.div(dec(purchase.exchangeRate))));

      const balance = await purchaseBalance(tx, ctx, id);
      if (input.direction === "OUT") {
        if (purchase.status === "CANCELLED") throw conflict("Закупівлю скасовано, оплатити її не можна.");
        if (settled.greaterThan(dec(balance.outstanding))) {
          throw invalid(`До сплати залишилося ${formatMoney(balance.outstanding, purchase.currency)}.`, {
            amount: "Сума більша за борг",
          });
        }
      } else if (settled.greaterThan(dec(balance.paid))) {
        throw invalid(
          `Постачальнику сплачено ${formatMoney(balance.paid, purchase.currency)}, більше повернути він не може.`,
          { amount: "Сума більша за сплачену" },
        );
      }
      const payment = await tx.payment.create({
        data: {
          tenantId: ctx.tenantId,
          direction: input.direction,
          kind: input.direction === "OUT" ? "PURCHASE" : "PURCHASE_REFUND",
          method: input.method,
          amount: input.amount,
          currency: input.currency,
          exchangeRate: input.exchangeRate,
          amountBase: amountBase.toFixed(),
          settledAmount: settled.toFixed(),
          purchaseId: id,
          comment: input.comment,
          paidAt: paymentTime(input.paidAt, ctx.settings.timezone),
          createdById: ctx.userId,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: input.direction === "OUT" ? "purchase.pay" : "purchase.refund",
        entityType: "purchase",
        entityId: id,
        summary: `${input.direction === "OUT" ? "Оплата" : "Повернення коштів від постачальника"} за закупівлею ${purchase.number}: ${formatMoney(input.amount, input.currency)}`,
      });
      return { id: payment.id };
    }),
  );
}

/** Помилковий платіж анулюється: запис лишається в історії, але не впливає на борг і рух грошей. */
export async function voidPurchasePayment(ctx: RequestContext, purchaseId: string, paymentId: string) {
  assertCan(ctx, "purchases.pay");
  return withTenant(ctx.tenantId, async (tx) => {
    const purchase = await lockPurchase(tx, purchaseId);
    const payment = await tx.payment.findFirst({ where: { id: paymentId, purchaseId } });
    if (!payment) throw notFound("Платіж");
    if (payment.voidedAt) return { ok: true };
    if (payment.direction === "OUT") {
      const balance = await purchaseBalance(tx, ctx, purchaseId);
      if (dec(payment.settledAmount).greaterThan(dec(balance.paid)))
        throw conflict("Постачальник уже повернув ці кошти. Спочатку анулюйте повернення.");
    }
    await tx.payment.update({
      where: { id: paymentId },
      data: { voidedAt: new Date(), voidedById: ctx.userId },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "payment.void",
      entityType: "purchase",
      entityId: purchaseId,
      summary: `Анульовано платіж ${formatMoney(payment.amount, payment.currency)} за закупівлею ${purchase.number}`,
    });
    return { ok: true };
  });
}

/** Закупівля з рядками, витратами, отриманнями, платежами та історією дій. */
export async function getPurchase(tx: Tx, ctx: RequestContext, id: string) {
  const purchase = await tx.purchase.findFirst({
    where: { id },
    include: {
      supplier: { select: { id: true, name: true, phone: true } },
      warehouse: { select: { id: true, name: true } },
      createdBy: { select: { name: true } },
      items: {
        orderBy: { sortOrder: "asc" },
        include: {
          variant: {
            select: {
              id: true,
              sku: true,
              barcode: true,
              color: true,
              size: true,
              model: true,
              configuration: true,
              weightKg: true,
              product: {
                select: {
                  id: true,
                  name: true,
                  unit: true,
                  attachments: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { id: true } },
                },
              },
            },
          },
        },
      },
      costs: { orderBy: { sortOrder: "asc" } },
      receipts: {
        orderBy: { receivedAt: "desc" },
        include: {
          warehouse: { select: { name: true } },
          createdBy: { select: { name: true } },
          items: { select: { variantId: true, quantity: true, totalCost: true } },
        },
      },
      payments: { orderBy: { createdAt: "desc" }, include: { createdBy: { select: { name: true } } } },
    },
  });
  if (!purchase) throw notFound("Закупівлю");
  const history = await tx.auditLog.findMany({
    where: { entityType: "purchase", entityId: id },
    orderBy: { seq: "desc" },
    take: 50,
    select: { id: true, summary: true, createdAt: true, user: { select: { name: true } } },
  });
  const { goods, extrasLost } = shortageOf(purchase.items);
  return json({
    ...purchase,
    items: purchase.items.map((item) => ({
      ...item,
      name: item.variant.product.name,
      label: variantLabel(item.variant),
      thumbId: item.variant.product.attachments[0]?.id ?? null,
      remaining: dec(item.quantity).minus(dec(item.receivedQuantity)),
    })),
    balance: await purchaseBalance(tx, ctx, id),
    shortage:
      purchase.status === "PARTIALLY_RECEIVED" ? { total: goods.plus(dec(purchase.extraTotal)), extrasLost } : null,
    history,
  });
}
export type PurchaseDetails = Awaited<ReturnType<typeof getPurchase>>;
