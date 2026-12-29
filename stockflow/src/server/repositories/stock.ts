import "server-only";
import { Prisma, type StockMovementType, type StockReferenceType } from "@/generated/prisma/client";
import type { MovementListQuery, StockListQuery } from "@/lib/schemas/stock";
import type { Unit } from "@/lib/units";
import { json } from "@/server/api/json";
import { type RequestContext, can, seesWholeStock } from "@/server/auth/context";
import type { Tx } from "@/server/db/tenant";
import { categoryScope, inCategory, matchesSearch } from "@/server/repositories/catalog";

export const STOCK_PAGE_SIZE = 40;
export const MOVEMENTS_PAGE_SIZE = 40;

const ORDER: Record<StockListQuery["sort"], Prisma.Sql> = {
  name: Prisma.sql`f.product_name COLLATE "uk-x-icu", f.sort_order, f.id`,
  quantity: Prisma.sql`f.quantity, f.id`,
  quantityDesc: Prisma.sql`f.quantity DESC, f.id`,
  costDesc: Prisma.sql`f.cost DESC, f.id`,
};

/** Коли товар востаннє продали, а якщо не продавали жодного разу, то коли він уперше надійшов. */
export const lastSoldAt = (tenantId: string, variantId: Prisma.Sql): Prisma.Sql => Prisma.sql`COALESCE(
  (SELECT m.occurred_at FROM stock_movements m WHERE m.tenant_id = ${tenantId}::uuid AND m.variant_id = ${variantId} AND m.type = 'SALE' ORDER BY m.seq DESC LIMIT 1),
  (SELECT m.occurred_at FROM stock_movements m WHERE m.tenant_id = ${tenantId}::uuid AND m.variant_id = ${variantId} ORDER BY m.seq LIMIT 1))`;

/** Залишки за варіантами: на одному складі або разом на всіх. */
export async function listStock(tx: Tx, ctx: RequestContext, query: StockListQuery, pageSize = STOCK_PAGE_SIZE) {
  const filter = {
    all: Prisma.sql`true`,
    in: Prisma.sql`f.quantity > 0`,
    low: Prisma.sql`f.quantity > 0 AND f.min_stock > 0 AND f.quantity <= f.min_stock`,
    out: Prisma.sql`f.quantity <= 0`,
    negative: Prisma.sql`f.quantity < 0`,
    slow: Prisma.sql`f.quantity > 0 AND ${lastSoldAt(ctx.tenantId, Prisma.sql`f.id`)} < now() - make_interval(days => ${ctx.settings.slowMovingDays}::int)`,
  }[query.stock];
  const showCosts = can(ctx, "costs.view");
  // Без дозволу на собівартість порядок за нею теж не показуємо: він видав би, що закуплено дорожче.
  const sort = query.sort === "costDesc" && !showCosts ? "name" : query.sort;
  const rows = await tx.$queryRaw<
    {
      id: string;
      product_id: string;
      product_name: string;
      unit: Unit;
      sku: string;
      barcode: string | null;
      color: string | null;
      size: string | null;
      model: string | null;
      configuration: string | null;
      storage_location: string | null;
      category_name: string | null;
      min_stock: Prisma.Decimal;
      quantity: Prisma.Decimal;
      cost: Prisma.Decimal;
      sale_price: Prisma.Decimal;
      sale_currency: "UAH" | "USD" | "EUR" | "CNY";
      idle_days: number | null;
      thumb_id: string | null;
      total_rows: number;
    }[]
  >`
    WITH f AS (
      SELECT v.id, v.product_id, p.name AS product_name, p.unit, v.sku, v.barcode, v.color, v.size, v.model, v.configuration, v.storage_location, v.sort_order,
        v.min_stock, v.sale_price, v.sale_currency, p.category_id, COALESCE(b.quantity, 0) AS quantity, COALESCE(b.cost, 0) AS cost
      FROM product_variants v JOIN products p ON p.id = v.product_id
      LEFT JOIN (
        SELECT variant_id, SUM(quantity) AS quantity, SUM(total_cost) AS cost FROM stock_balances
        WHERE tenant_id = ${ctx.tenantId}::uuid AND ${query.warehouse ? Prisma.sql`warehouse_id = ${query.warehouse}::uuid` : Prisma.sql`true`} GROUP BY variant_id
      ) b ON b.variant_id = v.id
      WHERE v.tenant_id = ${ctx.tenantId}::uuid AND v.archived_at IS NULL AND p.archived_at IS NULL
        AND ${categoryScope(ctx, Prisma.sql`p.category_id`)} AND ${inCategory(query.category, Prisma.sql`p.category_id`)} AND ${matchesSearch(query.q, Prisma.sql`v.search_text`)}
    ), page AS (
      SELECT f.*, COUNT(*) OVER ()::int AS total_rows, ROW_NUMBER() OVER (ORDER BY ${ORDER[sort]}) AS position
      FROM f WHERE ${filter} ORDER BY position LIMIT ${pageSize} OFFSET ${(query.page - 1) * pageSize}
    )
    SELECT page.id, page.product_id, page.product_name, page.unit::text AS unit, page.sku, page.barcode, page.color, page.size, page.model, page.configuration,
      page.storage_location, page.min_stock, page.quantity, page.cost, page.sale_price, page.sale_currency::text AS sale_currency, page.total_rows, c.name AS category_name,
      ${query.stock === "slow" ? Prisma.sql`EXTRACT(DAY FROM now() - ${lastSoldAt(ctx.tenantId, Prisma.sql`page.id`)})::int` : Prisma.sql`NULL::int`} AS idle_days,
      (SELECT a.id FROM attachments a WHERE a.tenant_id = ${ctx.tenantId}::uuid AND a.product_id = page.product_id ORDER BY a.sort_order, a.id LIMIT 1) AS thumb_id
    FROM page LEFT JOIN categories c ON c.id = page.category_id ORDER BY page.position`;
  return {
    total: rows[0]?.total_rows ?? 0,
    items: json(rows).map((row) => ({ ...row, cost: showCosts ? row.cost : null })),
  };
}
export type StockListItem = Awaited<ReturnType<typeof listStock>>["items"][number];

export interface StockTotals {
  products: number;
  units: string;
  low: number;
  out: number;
  negative: number;
  /** Закупівельна вартість залишків. null без дозволу costs.view. */
  cost: string | null;
  /** Скільки принесе продаж усіх залишків за поточними цінами, у базовій валюті. */
  potential: string;
  /** Товари з ціною у валюті, для якої не вказано курсу: до потенційної виручки вони не входять. */
  withoutRate: number;
}

/** Підсумок складу. Кількість низьких і нульових залишків збігається з тим, що покаже каталог після натискання. */
export async function stockTotals(tx: Tx, ctx: RequestContext, warehouseId?: string): Promise<StockTotals> {
  const rows = await tx.$queryRaw<
    {
      products: number;
      units: Prisma.Decimal;
      low: number;
      out: number;
      negative: number;
      cost: Prisma.Decimal;
      potential: Prisma.Decimal;
      without_rate: number;
    }[]
  >`
    WITH stock AS (
      SELECT variant_id, SUM(quantity) AS quantity, SUM(total_cost) AS cost FROM stock_balances
      WHERE tenant_id = ${ctx.tenantId}::uuid AND ${warehouseId ? Prisma.sql`warehouse_id = ${warehouseId}::uuid` : Prisma.sql`true`} GROUP BY variant_id
    ), v AS (
      SELECT pv.product_id, COALESCE(s.quantity, 0) AS quantity, COALESCE(s.cost, 0) AS cost, pv.min_stock, pv.sale_price,
        CASE WHEN pv.sale_currency::text = ${ctx.settings.baseCurrency} THEN 1 ELSE r.rate END AS rate
      FROM product_variants pv JOIN products p ON p.id = pv.product_id
      LEFT JOIN stock s ON s.variant_id = pv.id LEFT JOIN exchange_rates r ON r.tenant_id = pv.tenant_id AND r.currency = pv.sale_currency
      WHERE pv.tenant_id = ${ctx.tenantId}::uuid AND pv.archived_at IS NULL AND p.archived_at IS NULL AND ${categoryScope(ctx, Prisma.sql`p.category_id`)}
    )
    SELECT COUNT(DISTINCT product_id)::int AS products, COALESCE(SUM(quantity), 0) AS units,
      COUNT(DISTINCT product_id) FILTER (WHERE quantity > 0 AND min_stock > 0 AND quantity <= min_stock)::int AS low,
      COUNT(DISTINCT product_id) FILTER (WHERE quantity <= 0)::int AS out,
      COUNT(DISTINCT product_id) FILTER (WHERE quantity < 0)::int AS negative,
      COALESCE(SUM(cost), 0) AS cost, COALESCE(SUM(ROUND(GREATEST(quantity, 0) * sale_price * rate, 2)), 0) AS potential,
      COUNT(*) FILTER (WHERE quantity > 0 AND rate IS NULL)::int AS without_rate
    FROM v`;
  const { without_rate: withoutRate, ...row } = json(rows[0]!);
  return { ...row, withoutRate, cost: can(ctx, "costs.view") ? row.cost : null };
}

export interface MovementDocument {
  type: "SALE" | "PURCHASE" | "INVENTORY";
  id: string;
}

/** Документ, який спричинив рух, якщо людина має право його відкрити. Для повернення це чек, у якому воно показане. */
function movementDocument(
  ctx: RequestContext,
  row: {
    reference_type: StockReferenceType;
    reference_id: string | null;
    sale_id: string | null;
    sold_by: string | null;
  },
): MovementDocument | null {
  if (row.sale_id)
    return can(ctx, "sales.viewAll") || (can(ctx, "sales.create") && row.sold_by === ctx.userId)
      ? { type: "SALE", id: row.sale_id }
      : null;
  if (row.reference_id && row.reference_type === "PURCHASE_RECEIPT" && can(ctx, "purchases.view"))
    return { type: "PURCHASE", id: row.reference_id };
  if (row.reference_id && row.reference_type === "INVENTORY_COUNT" && seesWholeStock(ctx))
    return { type: "INVENTORY", id: row.reference_id };
  return null;
}

/** Журнал рухів. Сторінки за номером запису: нові операції не зсувають уже переглянуте. */
export async function listMovements(
  tx: Tx,
  ctx: RequestContext,
  query: MovementListQuery,
  pageSize = MOVEMENTS_PAGE_SIZE,
) {
  const rows = await tx.$queryRaw<
    {
      id: string;
      seq: bigint;
      type: StockMovementType;
      quantity: Prisma.Decimal;
      unit_cost: Prisma.Decimal;
      total_cost: Prisma.Decimal;
      quantity_before: Prisma.Decimal;
      quantity_after: Prisma.Decimal;
      reason: string | null;
      reference_type: StockReferenceType;
      reference_id: string | null;
      /** Чек, за яким товар продали або повернули, і хто його провів. */
      sale_id: string | null;
      sold_by: string | null;
      operation_id: string;
      occurred_at: Date;
      warehouse_name: string;
      user_name: string | null;
      variant_id: string;
      product_id: string;
      product_name: string;
      unit: Unit;
      sku: string;
      color: string | null;
      size: string | null;
      model: string | null;
      configuration: string | null;
    }[]
  >`
    SELECT m.id, m.seq, m.type::text AS type, m.quantity, m.unit_cost, m.total_cost, m.quantity_before, m.quantity_after, m.reason, m.reference_type::text AS reference_type,
      m.reference_id, s.id AS sale_id, s.created_by AS sold_by, m.operation_id, m.occurred_at, w.name AS warehouse_name, u.name AS user_name, v.id AS variant_id, v.product_id, p.name AS product_name, p.unit::text AS unit,
      v.sku, v.color, v.size, v.model, v.configuration
    FROM stock_movements m
    JOIN product_variants v ON v.id = m.variant_id JOIN products p ON p.id = v.product_id JOIN warehouses w ON w.id = m.warehouse_id LEFT JOIN users u ON u.id = m.user_id
    LEFT JOIN returns r ON m.reference_type = 'RETURN' AND r.id = m.reference_id
    LEFT JOIN sales s ON s.id = CASE m.reference_type WHEN 'SALE' THEN m.reference_id WHEN 'RETURN' THEN r.sale_id END
    WHERE m.tenant_id = ${ctx.tenantId}::uuid
      AND ${query.type ? Prisma.sql`m.type = ${query.type}::"StockMovementType"` : Prisma.sql`true`}
      AND ${query.warehouse ? Prisma.sql`m.warehouse_id = ${query.warehouse}::uuid` : Prisma.sql`true`}
      AND ${query.variant ? Prisma.sql`m.variant_id = ${query.variant}::uuid` : Prisma.sql`true`}
      AND ${query.product ? Prisma.sql`m.variant_id IN (SELECT id FROM product_variants WHERE product_id = ${query.product}::uuid)` : Prisma.sql`true`}
      AND ${query.reference ? Prisma.sql`m.reference_id = ANY(ARRAY[${query.reference}::uuid] || ARRAY(SELECT r.id FROM returns r WHERE r.sale_id = ${query.reference}::uuid))` : Prisma.sql`true`}
      AND ${query.before ? Prisma.sql`m.seq < ${query.before}::bigint` : Prisma.sql`true`}
      AND ${categoryScope(ctx, Prisma.sql`p.category_id`)} AND ${matchesSearch(query.q, Prisma.sql`v.search_text`)}
    ORDER BY m.seq DESC LIMIT ${pageSize + 1}`;
  const showCosts = can(ctx, "costs.view");
  const page = rows.slice(0, pageSize);
  return {
    items: json(page).map(({ reference_type, reference_id, sale_id, sold_by, ...row }) => ({
      ...row,
      document: movementDocument(ctx, { reference_type, reference_id, sale_id, sold_by }),
      unit_cost: showCosts ? row.unit_cost : null,
      total_cost: showCosts ? row.total_cost : null,
    })),
    next: rows.length > pageSize ? String(page.at(-1)!.seq) : null,
  };
}
export type MovementListItem = Awaited<ReturnType<typeof listMovements>>["items"][number];

export const listWarehouses = (tx: Tx, archived = false) =>
  tx.warehouse.findMany({
    where: archived ? {} : { archivedAt: null },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: { id: true, name: true, address: true, isDefault: true, archivedAt: true },
  });
export type WarehouseItem = Awaited<ReturnType<typeof listWarehouses>>[number];
