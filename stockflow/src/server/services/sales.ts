import "server-only";
import { Prisma, type SaleStatus } from "@/generated/prisma/client";
import { type Dec, dec, roundMoney, sum } from "@/lib/decimal";
import { type Discount, type PricedCart, calculateCart, salePriceBase } from "@/lib/domain/pricing";
import { returnableQuantity } from "@/lib/domain/returns";
import { formatMoney, variantLabel } from "@/lib/format";
import type { SaleInput, SaleListQuery } from "@/lib/schemas/sales";
import { likePattern, normalizeSearch } from "@/lib/search";
import { json } from "@/server/api/json";
import { audit } from "@/server/audit";
import { type RequestContext, assertCan, can } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { AppError, invalid, notFound } from "@/server/errors";
import { once } from "@/server/idempotency";
import { nextNumber } from "@/server/services/numbers";
import { loadRates } from "@/server/services/rates";
import { applyStock, assertQuantityFitsUnit, assertWarehouse } from "@/server/services/stock";

export interface CartInput {
  items: { variantId: string; quantity: string; discount?: Discount | null }[];
  discount?: Discount | null;
}

interface CartVariant {
  id: string;
  productName: string;
  variantName: string;
  sku: string;
  unit: Prisma.ProductModel["unit"];
  /** Ціна продажу в базовій валюті. */
  unitPrice: Dec;
}

/** Ціни та назви завжди бере сервер: значенням із браузера довіряти не можна. */
async function loadCart(
  tx: Tx,
  ctx: RequestContext,
  cart: CartInput,
): Promise<{ variants: CartVariant[]; priced: PricedCart }> {
  if ((cart.discount || cart.items.some((item) => item.discount)) && !can(ctx, "sales.discount")) {
    throw new AppError("FORBIDDEN", "У вас немає дозволу надавати знижки.");
  }
  const rows = await tx.productVariant.findMany({
    where: {
      id: { in: cart.items.map((item) => item.variantId) },
      archivedAt: null,
      product: { archivedAt: null, ...(ctx.categoryScope ? { categoryId: { in: [...ctx.categoryScope] } } : {}) },
    },
    select: {
      id: true,
      sku: true,
      color: true,
      size: true,
      model: true,
      configuration: true,
      salePrice: true,
      saleCurrency: true,
      product: { select: { name: true, unit: true } },
    },
  });
  const rates = await loadRates(tx, ctx);
  const variants = cart.items.map((item): CartVariant => {
    const row = rows.find((candidate) => candidate.id === item.variantId);
    if (!row)
      throw new AppError("NOT_FOUND", "Одного з товарів уже немає в каталозі. Приберіть його з кошика.", {
        details: [{ variantId: item.variantId }],
      });
    assertQuantityFitsUnit(item.quantity, row.product.unit, row.product.name);
    return {
      id: row.id,
      productName: row.product.name,
      variantName: variantLabel(row),
      sku: row.sku,
      unit: row.product.unit,
      unitPrice: salePriceBase(row.salePrice, row.saleCurrency, rates),
    };
  });
  const priced = calculateCart(
    cart.items.map((item, index) => ({
      quantity: item.quantity,
      unitPrice: variants[index]!.unitPrice,
      discount: item.discount,
    })),
    cart.discount,
  );
  return { variants, priced };
}

function assertExpectedTotal(expected: string, variants: CartVariant[], priced: PricedCart): void {
  if (dec(expected).equals(priced.total)) return;
  throw new AppError(
    "PRICE_CHANGED",
    `Ціни змінилися: тепер до сплати ${formatMoney(priced.total)}. Перевірте кошик і підтвердьте ще раз.`,
    {
      details: {
        total: priced.total,
        prices: variants.map((variant) => ({ variantId: variant.id, price: variant.unitPrice })),
      },
    },
  );
}

export interface PaymentInput {
  method: "CASH" | "CASHLESS";
  amount: string;
}

export function assertPaymentsMatch(payments: readonly PaymentInput[], due: Dec, message: string): void {
  const paid = sum(payments.map((payment) => payment.amount));
  if (!paid.equals(due))
    throw invalid(`${message}: очікувалося ${formatMoney(due)}, вказано ${formatMoney(paid)}.`, {
      payments: "Сума не збігається",
    });
}

/**
 * Проводить чек усередині вже відкритої транзакції. Використовується продажем і обміном.
 * Порядок важливий: спершу блокуються залишки, номер береться останнім.
 */
export async function insertSale(
  tx: Tx,
  ctx: RequestContext,
  input: {
    cart: CartInput;
    expectedTotal: string;
    warehouseId: string | null;
    comment: string | null;
    cashReceived: string | null;
    operationKey: string;
    exchangeReturnId?: string;
    /** Скільки вже зараховано з повернення (для обміну). */
    credited?: Dec;
    payments: readonly PaymentInput[];
  },
) {
  const warehouse = await assertWarehouse(tx, input.warehouseId);
  const { variants, priced } = await loadCart(tx, ctx, input.cart);
  assertExpectedTotal(input.expectedTotal, variants, priced);
  const credited = input.credited ?? dec(0);
  const due = priced.total.minus(credited);
  assertPaymentsMatch(input.payments, due, "Оплата не збігається із сумою чека");
  const cash = dec(input.payments.find((payment) => payment.method === "CASH")?.amount);
  if (input.cashReceived !== null && dec(input.cashReceived).lessThan(cash)) {
    throw invalid("Отримано менше готівки, ніж потрібно сплатити.", { cashReceived: "Замало готівки" });
  }

  const saleId = input.operationKey;
  const issued = await applyStock(
    tx,
    ctx,
    { referenceType: "SALE", referenceId: saleId, operationId: input.operationKey, allowNegative: true },
    input.cart.items.map((item) => ({
      warehouseId: warehouse.id,
      variantId: item.variantId,
      type: "SALE",
      quantity: dec(item.quantity).negated(),
    })),
  );
  const costTotal = sum(issued.map((line) => line.cost));
  const number = await nextNumber(tx, ctx.tenantId, "SALE");
  const soldAt = new Date();

  await tx.sale.create({
    data: {
      id: saleId,
      tenantId: ctx.tenantId,
      number,
      warehouseId: warehouse.id,
      subtotal: priced.subtotal.toFixed(),
      itemDiscount: priced.itemDiscount.toFixed(),
      cartDiscount: priced.cartDiscount.toFixed(),
      total: priced.total.toFixed(),
      costTotal: costTotal.toFixed(),
      itemsQuantity: sum(input.cart.items.map((item) => item.quantity)).toFixed(),
      cashReceived: input.cashReceived,
      comment: input.comment,
      exchangeReturnId: input.exchangeReturnId ?? null,
      createdById: ctx.userId,
      soldAt,
      searchText: normalizeSearch(
        [
          number,
          input.comment,
          ...variants.flatMap((variant) => [variant.productName, variant.variantName, variant.sku]),
        ]
          .filter(Boolean)
          .join(" "),
      ),
    },
    select: { id: true },
  });
  await tx.saleItem.createMany({
    data: input.cart.items.map((item, index) => {
      const variant = variants[index]!;
      const line = priced.lines[index]!;
      const cost = issued[index]!;
      return {
        tenantId: ctx.tenantId,
        saleId,
        variantId: variant.id,
        productName: variant.productName,
        variantName: variant.variantName,
        sku: variant.sku,
        unit: variant.unit,
        quantity: item.quantity,
        unitPrice: variant.unitPrice.toFixed(),
        itemDiscount: line.itemDiscount.toFixed(),
        cartDiscount: line.cartDiscount.toFixed(),
        total: line.total.toFixed(),
        unitCost: cost.unitCost.toFixed(),
        costTotal: cost.cost.toFixed(),
        sortOrder: index,
      };
    }),
  });
  const base = {
    tenantId: ctx.tenantId,
    direction: "IN" as const,
    kind: "SALE" as const,
    currency: ctx.settings.baseCurrency,
    saleId,
    createdById: ctx.userId,
    paidAt: soldAt,
  };
  const payments: Prisma.PaymentCreateManyInput[] = input.payments.map(({ method, amount }) => ({
    ...base,
    method,
    amount,
    amountBase: amount,
  }));
  if (credited.greaterThan(0))
    payments.push({
      ...base,
      method: "EXCHANGE",
      amount: credited.toFixed(),
      amountBase: credited.toFixed(),
      returnId: input.exchangeReturnId,
    });
  await tx.payment.createMany({ data: payments });
  await audit(tx, ctx, {
    action: "sale.create",
    entityType: "sale",
    entityId: saleId,
    summary: `Проведено чек ${number} на ${formatMoney(priced.total)}`,
  });

  return {
    id: saleId,
    number,
    soldAt,
    warehouseName: warehouse.name,
    subtotal: priced.subtotal,
    discount: priced.itemDiscount.plus(priced.cartDiscount),
    total: priced.total,
    itemsCount: input.cart.items.length,
    payments: input.payments.map((payment) => ({ ...payment })),
    change: input.cashReceived === null ? null : dec(input.cashReceived).minus(cash),
    // Прибуток бачить лише той, кому дозволено бачити собівартість.
    profit: can(ctx, "costs.view") ? priced.total.minus(roundMoney(costTotal)) : null,
  };
}

export async function createSale(ctx: RequestContext, input: SaleInput, operationKey: string) {
  assertCan(ctx, "sales.create");
  return withTenant(ctx.tenantId, async (tx) =>
    json(
      await once(tx, ctx, { key: operationKey, operation: "sale.create", request: input }, () =>
        insertSale(tx, ctx, {
          cart: { items: input.items, discount: input.discount },
          expectedTotal: input.expectedTotal,
          warehouseId: input.warehouseId,
          comment: input.comment,
          cashReceived: input.cashReceived,
          payments: input.payments,
          operationKey,
        }),
      ),
    ),
  );
}
export type SaleSummary = Awaited<ReturnType<typeof createSale>>;

export const SALES_PAGE_SIZE = 30;

/** Без дозволу «Усі чеки» працівник бачить лише власні. */
const ownSales = (ctx: RequestContext, column = Prisma.sql`s.created_by`): Prisma.Sql =>
  can(ctx, "sales.viewAll") ? Prisma.sql`true` : Prisma.sql`${column} = ${ctx.userId}::uuid`;

export async function listSales(
  tx: Tx,
  ctx: RequestContext,
  query: SaleListQuery & { start?: Date; end?: Date },
  pageSize = SALES_PAGE_SIZE,
) {
  const method =
    query.method === "MIXED"
      ? Prisma.sql`(SELECT COUNT(DISTINCT pay.method) FROM payments pay WHERE pay.tenant_id = s.tenant_id AND pay.sale_id = s.id AND pay.kind = 'SALE') > 1`
      : query.method
        ? Prisma.sql`EXISTS (SELECT 1 FROM payments pay WHERE pay.tenant_id = s.tenant_id AND pay.sale_id = s.id AND pay.kind = 'SALE' AND pay.method = ${query.method}::"PaymentMethod")`
        : Prisma.sql`true`;
  const where = Prisma.sql`s.tenant_id = ${ctx.tenantId}::uuid AND ${ownSales(ctx)} AND ${method}
    AND ${query.q ? Prisma.sql`s.search_text LIKE ${likePattern(normalizeSearch(query.q))}` : Prisma.sql`true`}
    AND ${query.start ? Prisma.sql`s.sold_at >= ${query.start}` : Prisma.sql`true`} AND ${query.end ? Prisma.sql`s.sold_at < ${query.end}` : Prisma.sql`true`}
    AND ${query.status ? Prisma.sql`s.status = ${query.status}::"SaleStatus"` : Prisma.sql`true`}
    AND ${query.user ? Prisma.sql`s.created_by = ${query.user}::uuid` : Prisma.sql`true`}`;
  const rows = await tx.$queryRaw<
    {
      id: string;
      number: string;
      status: SaleStatus;
      total: Prisma.Decimal;
      returned_total: Prisma.Decimal;
      cost: Prisma.Decimal;
      sold_at: Date;
      user_name: string;
      methods: string[] | null;
      first_item: string | null;
      items: number;
    }[]
  >`
    SELECT s.id, s.number, s.status::text AS status, s.total, s.returned_total, s.cost_total - s.returned_cost AS cost, s.sold_at, u.name AS user_name,
      (SELECT array_agg(DISTINCT pay.method::text) FROM payments pay WHERE pay.tenant_id = s.tenant_id AND pay.sale_id = s.id AND pay.kind = 'SALE') AS methods,
      i.first_item, i.items
    FROM (SELECT * FROM sales s WHERE ${where} ORDER BY s.sold_at DESC, s.id DESC LIMIT ${pageSize} OFFSET ${(query.page - 1) * pageSize}) s
    JOIN users u ON u.id = s.created_by
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS items, (array_agg(concat_ws(', ', si.product_name, NULLIF(si.variant_name, '')) ORDER BY si.sort_order))[1] AS first_item
      FROM sale_items si WHERE si.tenant_id = s.tenant_id AND si.sale_id = s.id
    ) i ON true
    ORDER BY s.sold_at DESC, s.id DESC`;
  const totals = await tx.$queryRaw<{ count: number; total: Prisma.Decimal; returned: Prisma.Decimal }[]>`
    SELECT COUNT(*)::int AS count, COALESCE(SUM(s.total), 0) AS total, COALESCE(SUM(s.returned_total), 0) AS returned FROM sales s WHERE ${where}`;
  const showCosts = can(ctx, "costs.view");
  return {
    ...json(totals[0]!),
    items: json(rows).map(({ cost, ...row }) => ({
      ...row,
      profit: showCosts ? dec(row.total).minus(dec(row.returned_total)).minus(roundMoney(cost)).toFixed() : null,
    })),
  };
}
/** Хто проводив чеки: для фільтра в історії. */
export const listCashiers = (tx: Tx, ctx: RequestContext) =>
  tx.$queryRaw<{ id: string; name: string }[]>`
    SELECT u.id, u.name FROM users u
    WHERE EXISTS (SELECT 1 FROM sales s WHERE s.tenant_id = ${ctx.tenantId}::uuid AND s.created_by = u.id) ORDER BY u.name`;
export type SaleListItem = Awaited<ReturnType<typeof listSales>>["items"][number];

export async function getSale(tx: Tx, ctx: RequestContext, id: string) {
  const sale = await tx.sale.findFirst({
    where: { id, ...(can(ctx, "sales.viewAll") ? {} : { createdById: ctx.userId }) },
    omit: { searchText: true },
    include: {
      warehouse: { select: { id: true, name: true } },
      createdBy: { select: { name: true } },
      exchangeReturn: { select: { id: true, number: true, saleId: true } },
      items: { orderBy: { sortOrder: "asc" } },
      payments: {
        where: { voidedAt: null },
        orderBy: { createdAt: "asc" },
        select: { id: true, kind: true, direction: true, method: true, amount: true, paidAt: true },
      },
      returns: {
        orderBy: { returnedAt: "desc" },
        include: {
          createdBy: { select: { name: true } },
          items: {
            select: {
              saleItemId: true,
              quantity: true,
              condition: true,
              restocked: true,
              total: true,
              costTotal: true,
            },
          },
          payments: { where: { voidedAt: null, kind: "SALE_REFUND" }, select: { method: true, amount: true } },
          exchangeSale: { select: { id: true, number: true, total: true } },
        },
      },
    },
  });
  if (!sale) throw notFound("Чек");
  const showCosts = can(ctx, "costs.view");
  const cost = dec(sale.costTotal).minus(dec(sale.returnedCost));
  return json({
    ...sale,
    costTotal: showCosts ? sale.costTotal : null,
    returnedCost: showCosts ? sale.returnedCost : null,
    netRevenue: dec(sale.total).minus(dec(sale.returnedTotal)),
    profit: showCosts ? dec(sale.total).minus(dec(sale.returnedTotal)).minus(roundMoney(cost)) : null,
    items: sale.items.map((item) => ({
      ...item,
      returnable: returnableQuantity(item),
      unitCost: showCosts ? item.unitCost : null,
      costTotal: showCosts ? item.costTotal : null,
      returnedCost: showCosts ? item.returnedCost : null,
    })),
    returns: sale.returns.map((entry) => ({
      ...entry,
      costTotal: showCosts ? entry.costTotal : null,
      items: entry.items.map((item) => ({ ...item, costTotal: showCosts ? item.costTotal : null })),
    })),
  });
}
export type SaleDetails = Awaited<ReturnType<typeof getSale>>;
