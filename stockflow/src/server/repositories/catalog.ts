import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { Currency } from "@/lib/domain/currency";
import type { ProductListQuery } from "@/lib/schemas/catalog";
import { normalizeBarcode } from "@/lib/barcode";
import { likePattern, normalizeSearch, searchTokens } from "@/lib/search";
import type { Unit } from "@/lib/units";
import { json } from "@/server/api/json";
import type { RequestContext } from "@/server/auth/context";
import type { Tx } from "@/server/db/tenant";

export const PRODUCTS_PAGE_SIZE = 40;

/** Працівник бачить лише дозволені категорії. Діє в усіх списках, пошуку, продажу та звітах. */
export const categoryScope = (ctx: Pick<RequestContext, "categoryScope">, column: Prisma.Sql): Prisma.Sql =>
  ctx.categoryScope === null ? Prisma.sql`true` : Prisma.sql`${column} = ANY(${[...ctx.categoryScope]}::uuid[])`;

/** Те саме обмеження для запитів Prisma: умова на товар. */
export const inScope = (ctx: Pick<RequestContext, "categoryScope">): Prisma.ProductWhereInput =>
  ctx.categoryScope === null ? {} : { categoryId: { in: [...ctx.categoryScope] } };

/** Кожне слово запиту має бути в назві, артикулі, штрихкоді, варіанті, категорії або постачальнику. */
export function matchesSearch(q: string, column: Prisma.Sql): Prisma.Sql {
  const tokens = searchTokens(q);
  if (tokens.length === 0) return Prisma.sql`true`;
  return Prisma.sql`(${Prisma.join(
    tokens.map((token) => Prisma.sql`${column} LIKE ${likePattern(token)}`),
    " AND ",
  )})`;
}

export const inCategory = (categoryId: string | undefined, column: Prisma.Sql): Prisma.Sql =>
  categoryId
    ? Prisma.sql`${column} IN (SELECT c.id FROM categories c WHERE c.id = ${categoryId}::uuid OR c.parent_id = ${categoryId}::uuid)`
    : Prisma.sql`true`;

export interface ProductRow {
  id: string;
  name: string;
  unit: Unit;
  archived_at: Date | null;
  category_name: string | null;
  thumb_id: string | null;
  variant_count: number;
  sku: string;
  barcode: string | null;
  price_min: Prisma.Decimal;
  price_max: Prisma.Decimal;
  sale_currency: Currency;
  purchase_price: Prisma.Decimal | null;
  purchase_currency: Currency;
  quantity: Prisma.Decimal;
  stock_cost: Prisma.Decimal;
  low_count: number;
  out_count: number;
  total_rows: number;
}

const ORDER: Record<ProductListQuery["sort"], Prisma.Sql> = {
  name: Prisma.sql`f.name COLLATE "uk-x-icu", f.id`,
  newest: Prisma.sql`f.created_at DESC, f.id DESC`,
  updated: Prisma.sql`f.updated_at DESC, f.id DESC`,
  price: Prisma.sql`f.price_min, f.id`,
  priceDesc: Prisma.sql`f.price_max DESC, f.id`,
  quantity: Prisma.sql`f.quantity, f.id`,
  quantityDesc: Prisma.sql`f.quantity DESC, f.id`,
};

/** Сторінка каталогу. Пошук, фільтри, сортування і підсумки рахує база, застосунок отримує лише рядки сторінки. */
export async function listProducts(
  tx: Tx,
  ctx: RequestContext,
  query: ProductListQuery,
  pageSize = PRODUCTS_PAGE_SIZE,
) {
  const stock = {
    all: Prisma.sql`true`,
    in: Prisma.sql`f.quantity > 0`,
    low: Prisma.sql`f.low_count > 0`,
    out: Prisma.sql`f.out_count > 0`,
  }[query.stock];

  const rows = await tx.$queryRaw<ProductRow[]>`
    WITH variant_stock AS (
      SELECT v.id, v.product_id, v.sku, v.barcode, v.sale_price, v.sale_currency, v.purchase_price, v.purchase_currency, v.min_stock, v.sort_order,
        v.search_text, COALESCE(b.quantity, 0) AS quantity, COALESCE(b.cost, 0) AS cost
      FROM product_variants v
      LEFT JOIN (
        SELECT variant_id, SUM(quantity) AS quantity, SUM(total_cost) AS cost FROM stock_balances
        WHERE tenant_id = ${ctx.tenantId}::uuid GROUP BY variant_id
      ) b ON b.variant_id = v.id
      WHERE v.tenant_id = ${ctx.tenantId}::uuid AND (v.archived_at IS NULL OR ${Boolean(query.archived)})
    ), f AS (
      SELECT p.id, p.name, p.unit, p.archived_at, p.category_id, p.created_at, p.updated_at,
        COUNT(*)::int AS variant_count,
        (array_agg(s.sku ORDER BY s.sort_order, s.id))[1] AS sku,
        (array_agg(s.barcode ORDER BY s.sort_order, s.id))[1] AS barcode,
        MIN(s.sale_price) AS price_min, MAX(s.sale_price) AS price_max,
        (array_agg(s.sale_currency ORDER BY s.sort_order, s.id))[1] AS sale_currency,
        (array_agg(s.purchase_price ORDER BY s.sort_order, s.id))[1] AS purchase_price,
        (array_agg(s.purchase_currency ORDER BY s.sort_order, s.id))[1] AS purchase_currency,
        SUM(s.quantity) AS quantity, SUM(s.cost) AS stock_cost,
        COUNT(*) FILTER (WHERE s.quantity > 0 AND s.min_stock > 0 AND s.quantity <= s.min_stock)::int AS low_count,
        COUNT(*) FILTER (WHERE s.quantity <= 0)::int AS out_count
      FROM products p JOIN variant_stock s ON s.product_id = p.id
      WHERE p.tenant_id = ${ctx.tenantId}::uuid
        AND ${query.archived ? Prisma.sql`p.archived_at IS NOT NULL` : Prisma.sql`p.archived_at IS NULL`}
        AND ${categoryScope(ctx, Prisma.sql`p.category_id`)}
        AND ${inCategory(query.category, Prisma.sql`p.category_id`)}
        AND ${query.supplier ? Prisma.sql`p.supplier_id = ${query.supplier}::uuid` : Prisma.sql`true`}
        AND ${query.q ? Prisma.sql`EXISTS (SELECT 1 FROM product_variants sv WHERE sv.tenant_id = p.tenant_id AND sv.product_id = p.id AND ${matchesSearch(query.q, Prisma.sql`sv.search_text`)})` : Prisma.sql`true`}
      GROUP BY p.id
    ), page AS (
      SELECT f.*, COUNT(*) OVER ()::int AS total_rows, ROW_NUMBER() OVER (ORDER BY ${ORDER[query.sort]}) AS position
      FROM f WHERE ${stock}
      ORDER BY position LIMIT ${pageSize} OFFSET ${(query.page - 1) * pageSize}
    )
    SELECT page.id, page.name, page.unit::text AS unit, page.archived_at, page.variant_count, page.sku, page.barcode, page.price_min, page.price_max,
      page.sale_currency::text AS sale_currency, page.purchase_price, page.purchase_currency::text AS purchase_currency, page.quantity, page.stock_cost,
      page.low_count, page.out_count, page.total_rows, c.name AS category_name,
      (SELECT a.id FROM attachments a WHERE a.tenant_id = ${ctx.tenantId}::uuid AND a.product_id = page.id ORDER BY a.sort_order, a.id LIMIT 1) AS thumb_id
    FROM page LEFT JOIN categories c ON c.id = page.category_id
    ORDER BY page.position`;

  const showCosts = ctx.permissions.has("costs.view");
  return {
    total: rows[0]?.total_rows ?? 0,
    items: json(rows).map(({ total_rows: _total, purchase_price, stock_cost, ...row }) => ({
      ...row,
      purchase_price: showCosts ? purchase_price : null,
      stock_cost: showCosts ? stock_cost : null,
    })),
  };
}
export type ProductListItem = Awaited<ReturnType<typeof listProducts>>["items"][number];

interface CatalogRow {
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
  sale_price: Prisma.Decimal;
  sale_currency: Currency;
  purchase_price: Prisma.Decimal | null;
  purchase_currency: Currency;
  weight_kg: Prisma.Decimal | null;
  quantity: Prisma.Decimal;
  thumb_id: string | null;
}

const catalogColumns = (warehouseId: string | null): Prisma.Sql => Prisma.sql`
  v.id, v.product_id, p.name AS product_name, p.unit::text AS unit, v.sku, v.barcode, v.color, v.size, v.model, v.configuration,
  v.sale_price, v.sale_currency::text AS sale_currency, v.purchase_price, v.purchase_currency::text AS purchase_currency, v.weight_kg,
  COALESCE((SELECT SUM(b.quantity) FROM stock_balances b WHERE b.tenant_id = v.tenant_id AND b.variant_id = v.id
    AND ${warehouseId ? Prisma.sql`b.warehouse_id = ${warehouseId}::uuid` : Prisma.sql`true`}), 0) AS quantity,
  (SELECT a.id FROM attachments a WHERE a.tenant_id = v.tenant_id AND a.product_id = v.product_id ORDER BY a.sort_order, a.id LIMIT 1) AS thumb_id`;

const present = (ctx: RequestContext, rows: CatalogRow[]) => {
  const showCosts = ctx.permissions.has("costs.view");
  return json(rows).map((row) => ({ ...row, purchase_price: showCosts ? row.purchase_price : null }));
};
export type CatalogItem = ReturnType<typeof present>[number];

const active = (ctx: RequestContext): Prisma.Sql =>
  Prisma.sql`v.tenant_id = ${ctx.tenantId}::uuid AND v.archived_at IS NULL AND p.archived_at IS NULL AND ${categoryScope(ctx, Prisma.sql`p.category_id`)}`;

/**
 * Швидкий пошук варіантів для продажу, закупівлі та складських операцій.
 * Точний збіг штрихкоду або артикула завжди перший, далі збіг на початку назви.
 */
export async function searchCatalog(
  tx: Tx,
  ctx: RequestContext,
  q: string,
  warehouseId: string | null,
  limit: number,
): Promise<CatalogItem[]> {
  const exact = q.trim();
  const rows = await tx.$queryRaw<CatalogRow[]>`
    SELECT ${catalogColumns(warehouseId)}
    FROM product_variants v JOIN products p ON p.id = v.product_id
    WHERE ${active(ctx)} AND ${matchesSearch(q, Prisma.sql`v.search_text`)}
    ORDER BY (v.barcode = ${normalizeBarcode(exact)}) IS TRUE DESC, (sf_normalize(v.sku) = ${normalizeSearch(exact)}) DESC,
      starts_with(v.search_text, ${normalizeSearch(exact)}) DESC, p.name COLLATE "uk-x-icu", v.sort_order, v.id
    LIMIT ${limit}`;
  return present(ctx, rows);
}

export async function findByBarcode(
  tx: Tx,
  ctx: RequestContext,
  code: string,
  warehouseId: string | null,
): Promise<CatalogItem | null> {
  const barcode = normalizeBarcode(code);
  const rows = await tx.$queryRaw<CatalogRow[]>`
    SELECT ${catalogColumns(warehouseId)}
    FROM product_variants v JOIN products p ON p.id = v.product_id
    WHERE ${active(ctx)} AND (v.barcode = ${barcode} OR sf_normalize(v.sku) = ${normalizeSearch(code)})
    ORDER BY (v.barcode = ${barcode}) IS TRUE DESC LIMIT 1`;
  return present(ctx, rows)[0] ?? null;
}

/** Найходовіші товари за 30 днів: каса показує їх одразу, без пошуку. */
export async function popularItems(
  tx: Tx,
  ctx: RequestContext,
  warehouseId: string | null,
  limit: number,
): Promise<CatalogItem[]> {
  const rows = await tx.$queryRaw<CatalogRow[]>`
    WITH sold AS (
      SELECT m.variant_id, COUNT(*) AS times FROM stock_movements m
      WHERE m.tenant_id = ${ctx.tenantId}::uuid AND m.type = 'SALE' AND m.occurred_at > now() - interval '30 days'
      GROUP BY m.variant_id
    )
    SELECT ${catalogColumns(warehouseId)}
    FROM product_variants v JOIN products p ON p.id = v.product_id LEFT JOIN sold ON sold.variant_id = v.id
    WHERE ${active(ctx)}
    ORDER BY COALESCE(sold.times, 0) DESC, v.created_at DESC, v.id
    LIMIT ${limit}`;
  return present(ctx, rows);
}

/** Варіанти за ID. Документи, створені до архівування товару, можуть попросити й архівні. */
export async function catalogByIds(
  tx: Tx,
  ctx: RequestContext,
  ids: string[],
  warehouseId: string | null,
  withArchived = false,
): Promise<CatalogItem[]> {
  if (ids.length === 0) return [];
  const rows = await tx.$queryRaw<CatalogRow[]>`
    SELECT ${catalogColumns(warehouseId)}
    FROM product_variants v JOIN products p ON p.id = v.product_id
    WHERE ${withArchived ? Prisma.sql`v.tenant_id = ${ctx.tenantId}::uuid AND ${categoryScope(ctx, Prisma.sql`p.category_id`)}` : active(ctx)} AND v.id = ANY(${ids}::uuid[])`;
  return present(ctx, rows);
}
