import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { dec, roundMoney } from "@/lib/decimal";
import { margin, markup, profit, profitability } from "@/lib/domain/finance";
import { type Period, type Range, buckets } from "@/lib/period";
import type { Unit } from "@/lib/units";
import { json } from "@/server/api/json";
import type { RequestContext } from "@/server/auth/context";
import type { Tx } from "@/server/db/tenant";
import { purchaseBalances } from "@/server/repositories/purchases";

/**
 * Рухи, які є втратою запасів: списання, розбіжності інвентаризації та уточнення собівартості товару,
 * проданого до надходження. Ручні коригування сюди не входять і показуються окремо.
 */
const STOCK_LOSS = Prisma.sql`(m.type IN ('WRITE_OFF', 'INVENTORY') OR (m.type = 'ADJUSTMENT' AND m.quantity = 0))`;

/** Повний звіт про прибуток за період. Єдине місце, де ці суми рахуються: панель, фінанси та експорт беруть їх звідси. */
export async function profitReport(tx: Tx, ctx: Pick<RequestContext, "tenantId">, range: Range) {
  const tenant = Prisma.sql`${ctx.tenantId}::uuid`;
  const rows = await tx.$queryRaw<
    {
      sales_count: number;
      items: Prisma.Decimal;
      subtotal: Prisma.Decimal;
      discounts: Prisma.Decimal;
      sales_total: Prisma.Decimal;
      sales_cost: Prisma.Decimal;
      returns_count: number;
      refunds_total: Prisma.Decimal;
      returned_cost: Prisma.Decimal;
      damaged_cost: Prisma.Decimal;
      operating_expenses: Prisma.Decimal;
      stock_losses: Prisma.Decimal;
      adjustments: Prisma.Decimal;
    }[]
  >`
    WITH s AS (
      SELECT COUNT(*)::int AS sales_count, COALESCE(SUM(items_quantity), 0) AS items, COALESCE(SUM(subtotal), 0) AS subtotal, COALESCE(SUM(item_discount + cart_discount), 0) AS discounts,
        COALESCE(SUM(total), 0) AS sales_total, COALESCE(SUM(cost_total), 0) AS sales_cost
      FROM sales WHERE tenant_id = ${tenant} AND sold_at >= ${range.start} AND sold_at < ${range.end}
    ), r AS (
      SELECT COUNT(*)::int AS returns_count, COALESCE(SUM(total), 0) AS refunds_total, COALESCE(SUM(cost_total), 0) AS returned_cost
      FROM returns WHERE tenant_id = ${tenant} AND returned_at >= ${range.start} AND returned_at < ${range.end}
    ), d AS (
      SELECT COALESCE(SUM(ri.cost_total), 0) AS damaged_cost FROM returns r JOIN return_items ri ON ri.return_id = r.id AND NOT ri.restocked
      WHERE r.tenant_id = ${tenant} AND r.returned_at >= ${range.start} AND r.returned_at < ${range.end}
    ), e AS (
      SELECT COALESCE(SUM(e.amount_base), 0) AS operating_expenses FROM expenses e JOIN expense_categories c ON c.id = e.category_id
      WHERE e.tenant_id = ${tenant} AND e.deleted_at IS NULL AND c.is_operating AND e.expense_date BETWEEN ${range.from}::date AND ${range.to}::date
    ), l AS (
      SELECT COALESCE(-SUM(m.total_cost) FILTER (WHERE ${STOCK_LOSS}), 0) AS stock_losses, COALESCE(SUM(m.total_cost) FILTER (WHERE NOT ${STOCK_LOSS}), 0) AS adjustments
      FROM stock_movements m
      WHERE m.tenant_id = ${tenant} AND m.type IN ('WRITE_OFF', 'INVENTORY', 'ADJUSTMENT') AND m.occurred_at >= ${range.start} AND m.occurred_at < ${range.end}
    )
    SELECT * FROM s, r, d, e, l`;
  const row = rows[0]!;
  const result = profit({
    salesTotal: row.sales_total,
    refundsTotal: row.refunds_total,
    salesCost: row.sales_cost,
    returnedCost: row.returned_cost,
    operatingExpenses: row.operating_expenses,
    stockLosses: row.stock_losses,
  });
  return json({
    salesCount: row.sales_count,
    itemsSold: row.items,
    returnsCount: row.returns_count,
    subtotal: row.subtotal,
    discounts: row.discounts,
    salesTotal: row.sales_total,
    refundsTotal: row.refunds_total,
    revenue: result.revenue,
    costOfGoods: roundMoney(result.costOfGoods),
    damagedCost: roundMoney(row.damaged_cost),
    grossProfit: roundMoney(result.grossProfit),
    operatingExpenses: row.operating_expenses,
    stockLosses: roundMoney(row.stock_losses),
    adjustments: roundMoney(row.adjustments),
    expenses: roundMoney(result.expenses),
    netProfit: roundMoney(result.netProfit),
    averageCheck: row.sales_count > 0 ? roundMoney(dec(row.sales_total).div(row.sales_count)) : null,
    markup: markup(result.revenue, result.costOfGoods),
    margin: margin(result.revenue, result.costOfGoods),
    profitability: profitability(result.netProfit, result.revenue),
  });
}
export type ProfitReport = Awaited<ReturnType<typeof profitReport>>;

const BUCKET_FORMAT = { hour: 'YYYY-MM-DD"T"HH24', day: "YYYY-MM-DD", month: "YYYY-MM" } as const;

/** Ряди для графіків. Дні без операцій повертаються з нулями, щоб графік не з'єднував сусідні точки через пропуск. */
export async function profitSeries(tx: Tx, ctx: Pick<RequestContext, "tenantId" | "settings">, period: Period) {
  const tenant = Prisma.sql`${ctx.tenantId}::uuid`;
  const { timezone } = ctx.settings;
  const format = BUCKET_FORMAT[period.granularity];
  const rows = await tx.$queryRaw<
    { bucket: string; revenue: Prisma.Decimal; cost: Prisma.Decimal; sales: number; expenses: Prisma.Decimal }[]
  >`
    WITH events AS (
      SELECT to_char(sold_at AT TIME ZONE ${timezone}, ${format}) AS bucket, total AS revenue, cost_total AS cost, 1 AS sales, 0::numeric AS expenses
      FROM sales WHERE tenant_id = ${tenant} AND sold_at >= ${period.start} AND sold_at < ${period.end}
      UNION ALL
      SELECT to_char(returned_at AT TIME ZONE ${timezone}, ${format}), -total, -cost_total, 0, 0
      FROM returns WHERE tenant_id = ${tenant} AND returned_at >= ${period.start} AND returned_at < ${period.end}
      UNION ALL
      SELECT to_char(m.occurred_at AT TIME ZONE ${timezone}, ${format}), 0, 0, 0, -m.total_cost
      FROM stock_movements m
      WHERE m.tenant_id = ${tenant} AND m.type IN ('WRITE_OFF', 'INVENTORY', 'ADJUSTMENT') AND ${STOCK_LOSS} AND m.occurred_at >= ${period.start} AND m.occurred_at < ${period.end}
      UNION ALL
      SELECT to_char(e.expense_date::timestamp, ${format}), 0, 0, 0, e.amount_base
      FROM expenses e JOIN expense_categories c ON c.id = e.category_id
      WHERE e.tenant_id = ${tenant} AND e.deleted_at IS NULL AND c.is_operating AND e.expense_date BETWEEN ${period.from}::date AND ${period.to}::date
    )
    SELECT bucket, SUM(revenue) AS revenue, SUM(cost) AS cost, SUM(sales)::int AS sales, SUM(expenses) AS expenses FROM events GROUP BY bucket`;
  const byBucket = new Map(rows.map((row) => [row.bucket, row]));
  return buckets(period, timezone).map((bucket) => {
    const row = byBucket.get(bucket);
    const gross = dec(row?.revenue).minus(dec(row?.cost));
    return {
      bucket,
      revenue: dec(row?.revenue).toFixed(2),
      grossProfit: roundMoney(gross).toFixed(2),
      netProfit: roundMoney(gross.minus(dec(row?.expenses))).toFixed(2),
      sales: row?.sales ?? 0,
    };
  });
}
export type SeriesPoint = Awaited<ReturnType<typeof profitSeries>>[number];

/** Продажі за вирахуванням повернень, рядок на варіант: основа звітів за товарами і категоріями. */
const netLines = (tenantId: string, range: Range): Prisma.Sql => Prisma.sql`
  SELECT si.variant_id, si.quantity, si.total AS revenue, si.cost_total AS cost
  FROM sales s JOIN sale_items si ON si.sale_id = s.id
  WHERE s.tenant_id = ${tenantId}::uuid AND s.sold_at >= ${range.start} AND s.sold_at < ${range.end}
  UNION ALL
  SELECT ri.variant_id, -ri.quantity, -ri.total, CASE WHEN ri.restocked THEN -ri.cost_total ELSE 0 END
  FROM returns r JOIN return_items ri ON ri.return_id = r.id
  WHERE r.tenant_id = ${tenantId}::uuid AND r.returned_at >= ${range.start} AND r.returned_at < ${range.end}`;

export const productSortKeys = ["revenue", "profit", "quantity", "margin"] as const;
export type ProductSort = (typeof productSortKeys)[number];

const PRODUCT_ORDER: Record<ProductSort, Prisma.Sql> = {
  revenue: Prisma.sql`revenue DESC, id`,
  profit: Prisma.sql`profit DESC, id`,
  quantity: Prisma.sql`quantity DESC, id`,
  margin: Prisma.sql`profit / NULLIF(revenue, 0) DESC NULLS LAST, id`,
};

/** Прибутковість товарів. Повернуті за період одиниці віднімаються, тому товар може мати і від'ємний результат. */
export async function productProfit(
  tx: Tx,
  ctx: Pick<RequestContext, "tenantId">,
  range: Range,
  options: { sort: ProductSort; limit: number; offset?: number; q?: string },
) {
  const rows = await tx.$queryRaw<
    {
      id: string;
      name: string;
      unit: Unit;
      category_name: string | null;
      quantity: Prisma.Decimal;
      revenue: Prisma.Decimal;
      cost: Prisma.Decimal;
      profit: Prisma.Decimal;
      thumb_id: string | null;
      total_rows: number;
    }[]
  >`
    WITH lines AS (${netLines(ctx.tenantId, range)}), totals AS (
      SELECT v.product_id AS id, SUM(l.quantity) AS quantity, SUM(l.revenue) AS revenue, SUM(l.cost) AS cost, SUM(l.revenue) - SUM(l.cost) AS profit
      FROM lines l JOIN product_variants v ON v.id = l.variant_id GROUP BY v.product_id
    ), page AS (
      SELECT t.*, COUNT(*) OVER ()::int AS total_rows, ROW_NUMBER() OVER (ORDER BY ${PRODUCT_ORDER[options.sort]}) AS position
      FROM totals t ORDER BY position LIMIT ${options.limit} OFFSET ${options.offset ?? 0}
    )
    SELECT page.id, p.name, p.unit::text AS unit, c.name AS category_name, page.quantity, page.revenue, page.cost, page.profit, page.total_rows,
      (SELECT a.id FROM attachments a WHERE a.tenant_id = p.tenant_id AND a.product_id = p.id ORDER BY a.sort_order, a.id LIMIT 1) AS thumb_id
    FROM page JOIN products p ON p.id = page.id LEFT JOIN categories c ON c.id = p.category_id ORDER BY page.position`;
  return {
    total: rows[0]?.total_rows ?? 0,
    items: json(rows).map(({ total_rows: _total, ...row }) => ({
      ...row,
      cost: roundMoney(row.cost).toFixed(),
      profit: roundMoney(row.profit).toFixed(),
      margin: margin(row.revenue, row.cost)?.toFixed() ?? null,
      markup: markup(row.revenue, row.cost)?.toFixed() ?? null,
    })),
  };
}
export type ProductProfitItem = Awaited<ReturnType<typeof productProfit>>["items"][number];

/** Прибутковість категорій верхнього рівня: підкатегорії входять до батьківської. */
export async function categoryProfit(tx: Tx, ctx: Pick<RequestContext, "tenantId">, range: Range) {
  const rows = await tx.$queryRaw<
    {
      id: string | null;
      name: string | null;
      quantity: Prisma.Decimal;
      revenue: Prisma.Decimal;
      cost: Prisma.Decimal;
    }[]
  >`
    WITH lines AS (${netLines(ctx.tenantId, range)})
    SELECT top.id, top.name, SUM(l.quantity) AS quantity, SUM(l.revenue) AS revenue, SUM(l.cost) AS cost
    FROM lines l JOIN product_variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
    LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN categories top ON top.id = COALESCE(c.parent_id, c.id)
    GROUP BY top.id, top.name ORDER BY revenue DESC, top.name`;
  return json(rows).map((row) => {
    const profitValue = dec(row.revenue).minus(dec(row.cost));
    return {
      ...row,
      name: row.name ?? "Без категорії",
      cost: roundMoney(row.cost).toFixed(),
      profit: roundMoney(profitValue).toFixed(),
      margin: margin(row.revenue, row.cost)?.toFixed() ?? null,
      markup: markup(row.revenue, row.cost)?.toFixed() ?? null,
    };
  });
}
export type CategoryProfitItem = Awaited<ReturnType<typeof categoryProfit>>[number];

/** Операційні витрати за категоріями за датою, до якої вони належать. */
export async function expensesByCategory(tx: Tx, ctx: Pick<RequestContext, "tenantId">, range: Range) {
  const rows = await tx.$queryRaw<
    { id: string; name: string; is_operating: boolean; amount: Prisma.Decimal; count: number }[]
  >`
    SELECT c.id, c.name, c.is_operating, SUM(e.amount_base) AS amount, COUNT(*)::int AS count
    FROM expenses e JOIN expense_categories c ON c.id = e.category_id
    WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL AND e.expense_date BETWEEN ${range.from}::date AND ${range.to}::date
    GROUP BY c.id ORDER BY amount DESC`;
  return json(rows);
}

/**
 * Рух грошей за датою фактичної оплати. З прибутком він не збігається і не повинен:
 * закупівля сьогодні стане собівартістю лише тоді, коли товар продадуть.
 */
export async function cashFlow(tx: Tx, ctx: Pick<RequestContext, "tenantId">, range: Range) {
  const rows = await tx.$queryRaw<
    {
      incoming: Prisma.Decimal;
      outgoing: Prisma.Decimal;
      sales: Prisma.Decimal;
      refunds: Prisma.Decimal;
      purchases: Prisma.Decimal;
      purchase_refunds: Prisma.Decimal;
      expenses: Prisma.Decimal;
      cash: Prisma.Decimal;
      cashless: Prisma.Decimal;
    }[]
  >`
    SELECT
      COALESCE(SUM(amount_base) FILTER (WHERE direction = 'IN'), 0) AS incoming,
      COALESCE(SUM(amount_base) FILTER (WHERE direction = 'OUT'), 0) AS outgoing,
      COALESCE(SUM(amount_base) FILTER (WHERE kind = 'SALE'), 0) AS sales,
      COALESCE(SUM(amount_base) FILTER (WHERE kind = 'SALE_REFUND'), 0) AS refunds,
      COALESCE(SUM(amount_base) FILTER (WHERE kind = 'PURCHASE'), 0) AS purchases,
      COALESCE(SUM(amount_base) FILTER (WHERE kind = 'PURCHASE_REFUND'), 0) AS purchase_refunds,
      COALESCE(SUM(amount_base) FILTER (WHERE kind = 'EXPENSE'), 0) AS expenses,
      COALESCE(SUM(CASE direction WHEN 'IN' THEN amount_base ELSE -amount_base END) FILTER (WHERE method = 'CASH'), 0) AS cash,
      COALESCE(SUM(CASE direction WHEN 'IN' THEN amount_base ELSE -amount_base END) FILTER (WHERE method = 'CASHLESS'), 0) AS cashless
    FROM payments
    WHERE tenant_id = ${ctx.tenantId}::uuid AND voided_at IS NULL AND method <> 'EXCHANGE' AND paid_at >= ${range.start} AND paid_at < ${range.end}`;
  const row = json(rows[0]!);
  return { ...row, net: dec(row.incoming).minus(dec(row.outgoing)).toFixed() };
}
export type CashFlow = Awaited<ReturnType<typeof cashFlow>>;

/** Стан розрахунків зараз, незалежно від обраного періоду. */
export async function obligations(tx: Tx, ctx: Pick<RequestContext, "tenantId">) {
  const rows = await tx.$queryRaw<
    {
      debt: Prisma.Decimal;
      outstanding: Prisma.Decimal;
      overpaid: Prisma.Decimal;
      purchases: number;
      unpaid_expenses: Prisma.Decimal;
      expenses: number;
    }[]
  >`
    WITH b AS (${purchaseBalances(ctx.tenantId)}), p AS (
      SELECT COALESCE(SUM(ROUND(debt * exchange_rate, 2)), 0) AS debt, COALESCE(SUM(ROUND(outstanding * exchange_rate, 2)), 0) AS outstanding,
        COALESCE(SUM(ROUND(overpaid * exchange_rate, 2)), 0) AS overpaid, COUNT(*) FILTER (WHERE outstanding > 0)::int AS purchases FROM b
    ), e AS (
      SELECT COALESCE(SUM(e.amount_base), 0) AS unpaid_expenses, COUNT(*)::int AS expenses FROM expenses e
      WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL AND e.purchase_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM payments pay WHERE pay.tenant_id = e.tenant_id AND pay.expense_id = e.id AND pay.voided_at IS NULL)
    )
    SELECT * FROM p, e`;
  const row = json(rows[0]!);
  return { ...row, unpaid: dec(row.outstanding).plus(dec(row.unpaid_expenses)).toFixed() };
}
export type Obligations = Awaited<ReturnType<typeof obligations>>;
