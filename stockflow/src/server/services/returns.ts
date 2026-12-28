import "server-only";
import { Prisma, type ReturnCondition, type ReturnReason, type ReturnSettlement } from "@/generated/prisma/client";
import { dec, roundMoney, sum } from "@/lib/decimal";
import { returnAmounts, settleExchange } from "@/lib/domain/returns";
import { formatMoney } from "@/lib/format";
import type { ReturnInput } from "@/lib/schemas/sales";
import { likePattern, normalizeSearch } from "@/lib/search";
import { json } from "@/server/api/json";
import { audit } from "@/server/audit";
import { type RequestContext, assertCan, can } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { conflict, invalid, notFound } from "@/server/errors";
import { once } from "@/server/idempotency";
import { nextNumber } from "@/server/services/numbers";
import { assertPaymentsMatch, insertSale } from "@/server/services/sales";
import { newId } from "@/lib/id";
import type { Unit } from "@/lib/units";
import { type StockLine, applyStock, assertQuantityFitsUnit, lockStock } from "@/server/services/stock";

/**
 * Повернення або обмін.
 *
 * Придатний товар повертається на склад за тією собівартістю, з якою його продали. Пошкоджений і бракований
 * на склад не потрапляє: його собівартість лишається у витратах, тому прибуток показує справжній збиток.
 * Обмін проводить повернення і новий чек однією транзакцією: або відбувається все, або нічого.
 */
export async function createReturn(ctx: RequestContext, saleId: string, input: ReturnInput, operationKey: string) {
  assertCan(ctx, "returns.create");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: "return.create", request: { saleId, ...input } }, async () => {
      // Блокування чека не дає двом працівникам повернути ту саму одиницю товару.
      await tx.$queryRaw`SELECT id FROM sales WHERE id = ${saleId}::uuid FOR UPDATE`;
      const sale = await tx.sale.findFirst({
        where: { id: saleId, ...(can(ctx, "sales.viewAll") ? {} : { createdById: ctx.userId }) },
        include: { items: true },
      });
      if (!sale) throw notFound("Чек");
      if (sale.status === "RETURNED") throw conflict("Усі товари цього чека вже повернено.");

      const progress = new Map(
        sale.items.map((item) => [
          item.id,
          { item, quantity: dec(item.returnedQuantity), total: dec(0), restocked: dec(0) },
        ]),
      );
      const lines = input.items.map((entry) => {
        const current = progress.get(entry.saleItemId);
        if (!current) throw notFound("Товар у чеку");
        const { item } = current;
        assertQuantityFitsUnit(entry.quantity, item.unit, item.productName);
        const amounts = returnAmounts({ ...item, returnedQuantity: current.quantity }, entry.quantity);
        const restocked = entry.condition === "RESALABLE";
        current.quantity = current.quantity.plus(dec(entry.quantity));
        current.total = current.total.plus(amounts.total);
        if (restocked) current.restocked = current.restocked.plus(amounts.cost);
        return { ...entry, item, ...amounts, restocked };
      });
      const total = sum(lines.map((line) => line.total));
      const restockedCost = sum(lines.filter((line) => line.restocked).map((line) => line.cost));

      const returnId = operationKey;
      const restock: StockLine[] = lines
        .filter((line) => line.restocked)
        .map((line) => ({
          warehouseId: sale.warehouseId,
          variantId: line.item.variantId,
          type: "RETURN",
          quantity: line.quantity,
          cost: line.cost,
          reason: `Повернення за чеком ${sale.number}`,
        }));
      const touched = [
        ...restock.map((line) => line.variantId),
        ...(input.exchange?.items ?? []).map((item) => item.variantId),
      ];
      await lockStock(
        tx,
        ctx,
        touched.map((variantId) => ({ warehouseId: sale.warehouseId, variantId })),
      );
      const applied = await applyStock(
        tx,
        ctx,
        { referenceType: "RETURN", referenceId: returnId, operationId: operationKey },
        restock,
      );

      const number = await nextNumber(tx, ctx.tenantId, "RETURN");
      await tx.return.create({
        data: {
          id: returnId,
          tenantId: ctx.tenantId,
          number,
          saleId,
          warehouseId: sale.warehouseId,
          settlement: input.exchange ? "EXCHANGE" : "REFUND",
          reason: input.reason,
          comment: input.comment,
          total: total.toFixed(),
          costTotal: restockedCost.toFixed(),
          createdById: ctx.userId,
          searchText: normalizeSearch(
            [
              number,
              sale.number,
              input.comment,
              ...lines.flatMap(({ item }) => [item.productName, item.variantName, item.sku]),
            ]
              .filter(Boolean)
              .join(" "),
          ),
        },
        select: { id: true },
      });
      await tx.returnItem.createMany({
        data: lines.map((line) => ({
          tenantId: ctx.tenantId,
          returnId,
          saleItemId: line.saleItemId,
          variantId: line.item.variantId,
          quantity: line.quantity,
          condition: line.condition,
          restocked: line.restocked,
          total: line.total.toFixed(),
          costTotal: line.cost.toFixed(),
        })),
      });
      for (const { item, quantity, total: added, restocked } of progress.values()) {
        if (quantity.equals(dec(item.returnedQuantity))) continue;
        await tx.saleItem.update({
          where: { id: item.id },
          data: {
            returnedQuantity: quantity.toFixed(),
            returnedTotal: dec(item.returnedTotal).plus(added).toFixed(),
            returnedCost: dec(item.returnedCost).plus(restocked).toFixed(),
          },
          select: { id: true },
        });
      }
      const complete = sale.items.every((item) => progress.get(item.id)!.quantity.equals(dec(item.quantity)));
      await tx.sale.update({
        where: { id: saleId },
        data: {
          status: complete ? "RETURNED" : "PARTIALLY_RETURNED",
          returnedTotal: dec(sale.returnedTotal).plus(total).toFixed(),
          returnedCost: dec(sale.returnedCost).plus(restockedCost).toFixed(),
        },
        select: { id: true },
      });

      const exchange = await settle(tx, ctx, {
        input,
        returnId,
        total,
        warehouseId: sale.warehouseId,
        saleNumber: sale.number,
      });
      await audit(tx, ctx, {
        action: "return.create",
        entityType: "sale",
        entityId: saleId,
        summary: `${input.exchange ? "Обмін" : "Повернення"} ${number} за чеком ${sale.number} на ${formatMoney(total)}`,
      });
      return {
        id: returnId,
        number,
        saleId,
        total,
        restocked: applied.length,
        damaged: lines.filter((line) => !line.restocked).length,
        refunded: sum(input.refunds.map((r) => r.amount)),
        exchange,
      };
    }),
  );
}

async function settle(
  tx: Tx,
  ctx: RequestContext,
  {
    input,
    returnId,
    total,
    warehouseId,
    saleNumber,
  }: { input: ReturnInput; returnId: string; total: ReturnType<typeof dec>; warehouseId: string; saleNumber: string },
) {
  const base = {
    tenantId: ctx.tenantId,
    direction: "OUT" as const,
    kind: "SALE_REFUND" as const,
    currency: ctx.settings.baseCurrency,
    returnId,
    createdById: ctx.userId,
  };
  const refunds: Prisma.PaymentCreateManyInput[] = input.refunds.map(({ method, amount }) => ({
    ...base,
    method,
    amount,
    amountBase: amount,
  }));

  if (!input.exchange) {
    assertPaymentsMatch(input.refunds, total, "Повернення коштів не збігається із сумою повернення");
    await tx.payment.createMany({ data: refunds });
    return null;
  }

  const next = await exchangeSale(tx, ctx, { exchange: input.exchange, returnId, total, warehouseId, saleNumber });
  const { credited, toRefund } = settleExchange(total, next.total);
  assertPaymentsMatch(input.refunds, toRefund, "Повернення різниці не збігається з розрахунком");
  if (credited.greaterThan(0))
    refunds.push({
      ...base,
      method: "EXCHANGE",
      amount: credited.toFixed(),
      amountBase: credited.toFixed(),
      saleId: next.id,
    });
  await tx.payment.createMany({ data: refunds });
  return { saleId: next.id, number: next.number, total: next.total, paid: next.total.minus(credited) };
}

async function exchangeSale(
  tx: Tx,
  ctx: RequestContext,
  {
    exchange,
    returnId,
    total,
    warehouseId,
    saleNumber,
  }: {
    exchange: NonNullable<ReturnInput["exchange"]>;
    returnId: string;
    total: ReturnType<typeof dec>;
    warehouseId: string;
    saleNumber: string;
  },
) {
  const expected = dec(exchange.expectedTotal);
  if (expected.isZero() && exchange.items.length === 0) throw invalid("Оберіть товар на обмін.");
  const { credited } = settleExchange(total, expected);
  return insertSale(tx, ctx, {
    cart: { items: exchange.items, discount: exchange.discount },
    expectedTotal: exchange.expectedTotal,
    warehouseId,
    comment: `Обмін за чеком ${saleNumber}`,
    cashReceived: null,
    payments: exchange.payments,
    operationKey: newId(),
    exchangeReturnId: returnId,
    credited,
  });
}

export const RETURNS_PAGE_SIZE = 30;

export async function listReturns(
  tx: Tx,
  ctx: RequestContext,
  query: { q: string; page: number; reason?: ReturnReason; start?: Date; end?: Date },
) {
  const own = can(ctx, "sales.viewAll") ? Prisma.sql`true` : Prisma.sql`r.created_by = ${ctx.userId}::uuid`;
  const where = Prisma.sql`r.tenant_id = ${ctx.tenantId}::uuid AND ${own}
    AND ${query.reason ? Prisma.sql`r.reason = ${query.reason}::"ReturnReason"` : Prisma.sql`true`}
    AND ${query.start ? Prisma.sql`r.returned_at >= ${query.start}` : Prisma.sql`true`} AND ${query.end ? Prisma.sql`r.returned_at < ${query.end}` : Prisma.sql`true`}
    AND ${query.q ? Prisma.sql`r.search_text LIKE ${likePattern(normalizeSearch(query.q))}` : Prisma.sql`true`}`;
  const rows = await tx.$queryRaw<
    {
      id: string;
      number: string;
      sale_id: string;
      sale_number: string;
      settlement: ReturnSettlement;
      reason: ReturnReason;
      comment: string | null;
      total: Prisma.Decimal;
      returned_at: Date;
      user_name: string;
      items: { name: string; quantity: string; condition: ReturnCondition; unit: Unit }[];
      loss: Prisma.Decimal;
      total_rows: number;
    }[]
  >`
    SELECT r.id, r.number, r.sale_id, s.number AS sale_number, r.settlement::text AS settlement, r.reason::text AS reason, r.comment, r.total, r.returned_at, u.name AS user_name,
      i.items, i.loss, r.total_rows
    FROM (
      SELECT r.*, COUNT(*) OVER ()::int AS total_rows FROM returns r WHERE ${where}
      ORDER BY r.returned_at DESC, r.id DESC LIMIT ${RETURNS_PAGE_SIZE} OFFSET ${(query.page - 1) * RETURNS_PAGE_SIZE}
    ) r JOIN sales s ON s.id = r.sale_id JOIN users u ON u.id = r.created_by
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object('name', concat_ws(', ', si.product_name, NULLIF(si.variant_name, '')), 'quantity', ri.quantity::text, 'condition', ri.condition, 'unit', si.unit)) AS items,
        COALESCE(SUM(ri.cost_total) FILTER (WHERE NOT ri.restocked), 0) AS loss
      FROM return_items ri JOIN sale_items si ON si.id = ri.sale_item_id WHERE ri.tenant_id = r.tenant_id AND ri.return_id = r.id
    ) i ON true
    ORDER BY r.returned_at DESC, r.id DESC`;
  const showCosts = can(ctx, "costs.view");
  return {
    total: rows[0]?.total_rows ?? 0,
    items: json(rows).map((row) => ({ ...row, loss: showCosts ? roundMoney(row.loss).toFixed() : null })),
  };
}
export type ReturnListItem = Awaited<ReturnType<typeof listReturns>>["items"][number];
