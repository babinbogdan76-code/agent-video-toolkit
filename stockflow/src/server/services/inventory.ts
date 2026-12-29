import "server-only";
import type { z } from "zod";
import { Prisma, type InventoryStatus } from "@/generated/prisma/client";
import { dec, roundCost, sum } from "@/lib/decimal";
import { POSITIONS_FORMS, POSITIONS_OBJECT_FORMS, formatCount, formatMoney, formatQuantity } from "@/lib/format";
import type { inventoryCountSchema, inventoryItemsSchema, inventoryStartSchema } from "@/lib/schemas/stock";
import type { Unit } from "@/lib/units";
import { json } from "@/server/api/json";
import { audit } from "@/server/audit";
import { type RequestContext, assertCan, can, seesWholeStock } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { AppError, conflict, invalid, notFound } from "@/server/errors";
import { once } from "@/server/idempotency";
import { matchesSearch } from "@/server/repositories/catalog";
import { namesAndMore, notify } from "@/server/services/notifications";
import { nextNumber } from "@/server/services/numbers";
import { type Shortage, applyStock, assertQuantityFitsUnit, assertWarehouse } from "@/server/services/stock";

export const INVENTORY_PAGE_SIZE = 50;

/**
 * Рахувати можуть кілька людей одночасно (спільне блокування), а завершення чекає на всіх і не пускає нових
 * (виняткове блокування).
 */
async function lockCount(tx: Tx, id: string, forUpdate = true) {
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM inventory_counts WHERE id = ${id}::uuid ${forUpdate ? Prisma.sql`FOR UPDATE` : Prisma.sql`FOR SHARE`}`;
  if (rows.length === 0) throw notFound("Інвентаризацію");
  const count = await tx.inventoryCount.findUniqueOrThrow({ where: { id } });
  if (count.status !== "IN_PROGRESS")
    throw new AppError(
      "CONFLICT",
      `Цю інвентаризацію ${count.status === "CANCELLED" ? "скасовано" : "вже завершено"}, змінити її не можна.`,
      { details: { status: count.status } },
    );
  return count;
}

export async function startInventory(
  ctx: RequestContext,
  input: z.output<typeof inventoryStartSchema>,
  operationKey: string,
) {
  assertCan(ctx, "inventory.count");
  return withTenant(
    ctx.tenantId,
    (tx) =>
      once(tx, ctx, { key: operationKey, operation: "inventory.start", request: input }, async () => {
        const warehouse = await assertWarehouse(tx, input.warehouseId);
        if (
          input.categoryId &&
          !(await tx.category.findFirst({ where: { id: input.categoryId }, select: { id: true } }))
        )
          throw notFound("Категорію");
        const number = await nextNumber(tx, ctx.tenantId, "INVENTORY");
        const count = await tx.inventoryCount.create({
          data: {
            tenantId: ctx.tenantId,
            number,
            warehouseId: warehouse.id,
            categoryId: input.categoryId,
            comment: input.comment,
            startedById: ctx.userId,
          },
          select: { id: true },
        });
        const added = await tx.$executeRaw`
          INSERT INTO inventory_items (id, tenant_id, count_id, variant_id, expected_quantity)
          SELECT gen_random_uuid(), v.tenant_id, ${count.id}::uuid, v.id, COALESCE(b.quantity, 0)
          FROM product_variants v JOIN products p ON p.id = v.product_id
          LEFT JOIN stock_balances b ON b.warehouse_id = ${warehouse.id}::uuid AND b.variant_id = v.id
          WHERE v.tenant_id = ${ctx.tenantId}::uuid AND v.archived_at IS NULL AND p.archived_at IS NULL
            AND ${input.categoryId ? Prisma.sql`p.category_id IN (SELECT id FROM categories WHERE id = ${input.categoryId}::uuid OR parent_id = ${input.categoryId}::uuid)` : Prisma.sql`true`}`;
        if (added === 0) throw invalid("Немає товарів для підрахунку. Додайте товари або оберіть іншу категорію.");
        await audit(tx, ctx, {
          action: "inventory.start",
          entityType: "inventory",
          entityId: count.id,
          summary: `Розпочато інвентаризацію ${number}, склад «${warehouse.name}»: ${formatCount(added, POSITIONS_FORMS)}`,
        });
        return { id: count.id, number };
      }),
    { timeout: 60_000 },
  );
}

/**
 * Записує фактичну кількість. Облікова кількість береться на момент підрахунку, тому продажі, проведені після нього,
 * не створюють хибної нестачі. Це стосується і числа, яке пристрій без зв'язку надіслав пізніше: `ago` каже, скільки
 * секунд тому товар порахували, а журнал рухів показує, скільки його тоді було.
 */
export async function countItem(
  ctx: RequestContext,
  id: string,
  { ago, ...input }: z.output<typeof inventoryCountSchema>,
  operationKey: string,
) {
  assertCan(ctx, "inventory.count");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: "inventory.count", request: { id, ...input } }, async () => {
      const count = await lockCount(tx, id, false);
      const variant = await tx.productVariant.findFirst({
        where: { id: input.variantId, archivedAt: null },
        select: { product: { select: { name: true, unit: true } } },
      });
      if (!variant) throw notFound("Товар");
      const { name, unit } = variant.product;
      if (input.quantity !== null) assertQuantityFitsUnit(input.quantity, unit, name);

      const balance = await tx.stockBalance.findUnique({
        where: { warehouseId_variantId: { warehouseId: count.warehouseId, variantId: input.variantId } },
      });
      const expected = dec(balance?.quantity)
        .minus(ago > 0 ? await movedSince(tx, ctx, count.warehouseId, input.variantId, ago) : 0)
        .toFixed();
      const unitCost =
        balance && !dec(balance.quantity).isZero()
          ? dec(balance.totalCost).div(dec(balance.quantity)).toDecimalPlaces(6).toFixed()
          : "0";
      const counted = { id, variantId: input.variantId, quantity: input.quantity, expected, unitCost, ago };
      const row = await (input.mode === "add"
        ? addCounted(tx, ctx, counted)
        : setCounted(tx, ctx, counted, input.before, { name, unit }));
      return { variantId: input.variantId, name, ...row };
    }),
  );
}

interface CountedItem {
  id: string;
  variantId: string;
  quantity: string | null;
  expected: string;
  unitCost: string;
  ago: number;
}

interface CountedRow {
  expected_quantity: Prisma.Decimal;
  counted_quantity: Prisma.Decimal | null;
}

const momentOf = (ago: number): Prisma.Sql => Prisma.sql`(now() - make_interval(secs => ${ago}::int))`;

/** На скільки змінився залишок після підрахунку. */
async function movedSince(tx: Tx, ctx: RequestContext, warehouseId: string, variantId: string, ago: number) {
  const [row] = await tx.$queryRaw<{ moved: Prisma.Decimal }[]>`
    SELECT COALESCE(SUM(quantity), 0) AS moved FROM stock_movements
    WHERE tenant_id = ${ctx.tenantId}::uuid AND warehouse_id = ${warehouseId}::uuid AND variant_id = ${variantId}::uuid
      AND created_at > ${momentOf(ago)}`;
  return row!.moved;
}

const insertCounted = (ctx: RequestContext, item: CountedItem): Prisma.Sql => Prisma.sql`
  INSERT INTO inventory_items AS i (id, tenant_id, count_id, variant_id, expected_quantity, counted_quantity, unit_cost, counted_by, counted_at)
  VALUES (gen_random_uuid(), ${ctx.tenantId}::uuid, ${item.id}::uuid, ${item.variantId}::uuid, ${item.expected}::numeric, ${item.quantity}::numeric,
    ${item.unitCost}::numeric, ${item.quantity === null ? null : ctx.userId}::uuid, ${item.quantity === null ? Prisma.sql`NULL` : momentOf(item.ago)})
  ON CONFLICT (count_id, variant_id) DO UPDATE SET unit_cost = EXCLUDED.unit_cost, counted_by = EXCLUDED.counted_by`;

/** Додає до порахованого. Облікова кількість лишається від того підрахунку, який був пізніше. */
async function addCounted(tx: Tx, ctx: RequestContext, item: CountedItem): Promise<CountedRow> {
  const [row] = await tx.$queryRaw<CountedRow[]>`${insertCounted(ctx, item)},
      expected_quantity = CASE WHEN i.counted_at > EXCLUDED.counted_at THEN i.expected_quantity ELSE EXCLUDED.expected_quantity END,
      counted_at = GREATEST(i.counted_at, EXCLUDED.counted_at),
      counted_quantity = COALESCE(i.counted_quantity, 0) + EXCLUDED.counted_quantity
    RETURNING i.expected_quantity, i.counted_quantity`;
  return row!;
}

/** Замінює пораховане, але лише те, яке людина бачила. Порівняння в самому записі, тож двоє не обженуть одне одного. */
async function setCounted(
  tx: Tx,
  ctx: RequestContext,
  item: CountedItem,
  before: string | null | undefined,
  product: { name: string; unit: Unit },
): Promise<CountedRow> {
  const seen =
    before === undefined ? Prisma.sql`true` : Prisma.sql`i.counted_quantity IS NOT DISTINCT FROM ${before}::numeric`;
  const [row] = await tx.$queryRaw<CountedRow[]>`${insertCounted(ctx, item)},
      expected_quantity = EXCLUDED.expected_quantity, counted_at = EXCLUDED.counted_at, counted_quantity = EXCLUDED.counted_quantity
    WHERE ${seen}
    RETURNING i.expected_quantity, i.counted_quantity`;
  if (row) return row;
  const [actual] = await tx.$queryRaw<(CountedRow & { counted_by: string | null })[]>`
    SELECT i.expected_quantity, i.counted_quantity, u.name AS counted_by
    FROM inventory_items i LEFT JOIN users u ON u.id = i.counted_by
    WHERE i.tenant_id = ${ctx.tenantId}::uuid AND i.count_id = ${item.id}::uuid AND i.variant_id = ${item.variantId}::uuid`;
  const { counted_by: author, ...current } = actual!;
  const same = (value: Prisma.Decimal | string | null): string | null => value && dec(value).toFixed();
  if (same(current.counted_quantity) === same(item.quantity)) return current;
  const now =
    current.counted_quantity === null
      ? "підрахунок тим часом скинуто"
      : `тим часом уже записано ${formatQuantity(current.counted_quantity, product.unit)}${author ? ` (${author})` : ""}`;
  const refused =
    item.quantity === null ? "не скинуто" : `ваші ${formatQuantity(item.quantity, product.unit)} не записано`;
  throw new AppError("CONFLICT", `«${product.name}»: ${now}, тому ${refused}.`, { details: json(current) });
}

const summarySql = (tenantId: string, id: string): Prisma.Sql => Prisma.sql`
  SELECT COUNT(*)::int AS items, COUNT(i.counted_quantity)::int AS counted,
    COUNT(*) FILTER (WHERE i.counted_quantity <> i.expected_quantity)::int AS different,
    COALESCE(SUM(i.counted_quantity - i.expected_quantity) FILTER (WHERE i.counted_quantity > i.expected_quantity), 0) AS surplus_quantity,
    COALESCE(SUM(i.expected_quantity - i.counted_quantity) FILTER (WHERE i.counted_quantity < i.expected_quantity), 0) AS shortage_quantity,
    COALESCE(SUM(ROUND((i.counted_quantity - i.expected_quantity) * i.unit_cost, 4)) FILTER (WHERE i.counted_quantity > i.expected_quantity), 0) AS surplus_value,
    COALESCE(SUM(ROUND((i.expected_quantity - i.counted_quantity) * i.unit_cost, 4)) FILTER (WHERE i.counted_quantity < i.expected_quantity), 0) AS shortage_value
  FROM inventory_items i WHERE i.tenant_id = ${tenantId}::uuid AND i.count_id = ${id}::uuid`;

/** Товару вибуло більше, ніж його нарахували, отже число застаріло. «Є 5, потрібно 24» цього не пояснило б. */
function recount(error: unknown): never {
  if (!(error instanceof AppError) || error.code !== "INSUFFICIENT_STOCK") throw error;
  const names = (error.extra.details as Shortage[]).map(({ name }) => `«${name}»`);
  throw new AppError(
    error.code,
    `Порахуйте ще раз: ${namesAndMore(names, names.length)}. Після підрахунку товару вибуло більше, ніж було пораховано.`,
    error.extra,
  );
}

/** Застосовує різницю до залишків. Непораховані товари лишаються без змін. */
export async function applyInventory(ctx: RequestContext, id: string, operationKey: string) {
  assertCan(ctx, "inventory.approve");
  return withTenant(
    ctx.tenantId,
    (tx) =>
      once(tx, ctx, { key: operationKey, operation: "inventory.apply", request: { id } }, async () => {
        const count = await lockCount(tx, id);
        const items = await tx.inventoryItem.findMany({
          where: { countId: id, countedQuantity: { not: null } },
          orderBy: { variantId: "asc" },
        });
        if (items.length === 0) throw invalid("Ще не пораховано жодного товару.");
        const different = items.filter((item) => !dec(item.countedQuantity).equals(dec(item.expectedQuantity)));
        const applied = await applyStock(
          tx,
          ctx,
          { referenceType: "INVENTORY_COUNT", referenceId: id, operationId: operationKey },
          different.map((item) => ({
            warehouseId: count.warehouseId,
            variantId: item.variantId,
            type: "INVENTORY",
            quantity: dec(item.countedQuantity).minus(dec(item.expectedQuantity)),
            reason: `Інвентаризація ${count.number}`,
          })),
        ).catch(recount);
        for (const [index, line] of applied.entries()) {
          const value = line.quantity.isNegative() ? line.cost.negated() : line.cost;
          await tx.inventoryItem.update({
            where: { id: different[index]!.id },
            data: { differenceCost: value.toFixed() },
            select: { id: true },
          });
        }
        const surplus = roundCost(sum(applied.filter((line) => line.quantity.greaterThan(0)).map((line) => line.cost)));
        const shortage = roundCost(sum(applied.filter((line) => line.quantity.lessThan(0)).map((line) => line.cost)));
        await tx.inventoryCount.update({
          where: { id },
          data: {
            status: "COMPLETED",
            completedAt: new Date(),
            completedById: ctx.userId,
            itemsCounted: items.length,
            surplusValue: surplus.toFixed(),
            shortageValue: shortage.toFixed(),
          },
          select: { id: true },
        });
        await audit(tx, ctx, {
          action: "inventory.apply",
          entityType: "inventory",
          entityId: id,
          summary: `Завершено інвентаризацію ${count.number}: пораховано ${formatCount(items.length, POSITIONS_OBJECT_FORMS)}, розбіжностей ${different.length}, нестача ${formatMoney(shortage)}, надлишок ${formatMoney(surplus)}`,
        });
        await notify(tx, ctx, [
          {
            type: "INVENTORY_COMPLETED",
            severity: shortage.greaterThan(0) ? "WARNING" : "INFO",
            title: "Інвентаризацію завершено",
            body: `${count.number}: пораховано ${formatCount(items.length, POSITIONS_OBJECT_FORMS)}, розбіжностей ${different.length}.`,
            link: `/inventory/${id}`,
            permission: "stock.view",
            key: `inventory:${id}`,
          },
        ]);
        return { id, counted: items.length, different: different.length };
      }),
    { timeout: 120_000 },
  );
}

export async function cancelInventory(ctx: RequestContext, id: string) {
  assertCan(ctx, "inventory.count");
  return withTenant(ctx.tenantId, async (tx) => {
    const count = await lockCount(tx, id);
    if (count.startedById !== ctx.userId && !can(ctx, "inventory.approve"))
      throw conflict("Скасувати інвентаризацію може той, хто її розпочав, або керівник.");
    await tx.inventoryCount.update({
      where: { id },
      data: { status: "CANCELLED", cancelledAt: new Date() },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "inventory.cancel",
      entityType: "inventory",
      entityId: id,
      summary: `Скасовано інвентаризацію ${count.number}`,
    });
    return { ok: true };
  });
}

/** Інвентаризація показує весь склад, тому для працівника з обмеженням за категоріями її наче немає. */
function assertVisible(ctx: RequestContext): void {
  if (!seesWholeStock(ctx)) throw notFound("Інвентаризацію");
}

export async function listInventories(tx: Tx, ctx: RequestContext, page: number) {
  assertVisible(ctx);
  const size = 30;
  const rows = await tx.$queryRaw<
    {
      id: string;
      number: string;
      status: InventoryStatus;
      warehouse_name: string;
      category_name: string | null;
      started_at: Date;
      completed_at: Date | null;
      user_name: string | null;
      items: number;
      counted: number;
      surplus_value: Prisma.Decimal;
      shortage_value: Prisma.Decimal;
      total_rows: number;
    }[]
  >`
    SELECT c.id, c.number, c.status::text AS status, w.name AS warehouse_name, cat.name AS category_name, c.started_at, c.completed_at, u.name AS user_name,
      i.items, i.counted, c.surplus_value, c.shortage_value, c.total_rows
    FROM (SELECT ic.*, COUNT(*) OVER ()::int AS total_rows FROM inventory_counts ic WHERE ic.tenant_id = ${ctx.tenantId}::uuid ORDER BY ic.started_at DESC LIMIT ${size} OFFSET ${(page - 1) * size}) c
    JOIN warehouses w ON w.id = c.warehouse_id LEFT JOIN categories cat ON cat.id = c.category_id LEFT JOIN users u ON u.id = c.started_by
    LEFT JOIN LATERAL (SELECT COUNT(*)::int AS items, COUNT(x.counted_quantity)::int AS counted FROM inventory_items x WHERE x.tenant_id = c.tenant_id AND x.count_id = c.id) i ON true
    ORDER BY c.started_at DESC`;
  const showCosts = can(ctx, "costs.view");
  return {
    total: rows[0]?.total_rows ?? 0,
    pageSize: size,
    items: json(rows).map((row) => ({
      ...row,
      surplus_value: showCosts ? row.surplus_value : null,
      shortage_value: showCosts ? row.shortage_value : null,
    })),
  };
}
export type InventoryListItem = Awaited<ReturnType<typeof listInventories>>["items"][number];

export async function getInventory(tx: Tx, ctx: RequestContext, id: string) {
  assertVisible(ctx);
  const count = await tx.inventoryCount.findFirst({
    where: { id },
    include: {
      warehouse: { select: { id: true, name: true } },
      category: { select: { name: true } },
      startedBy: { select: { name: true } },
      completedBy: { select: { name: true } },
    },
  });
  if (!count) throw notFound("Інвентаризацію");
  const summary = await inventorySummary(tx, ctx, id);
  const showCosts = can(ctx, "costs.view");
  return json({
    ...count,
    surplusValue: showCosts ? count.surplusValue : null,
    shortageValue: showCosts ? count.shortageValue : null,
    summary,
  });
}
export type InventoryDetails = Awaited<ReturnType<typeof getInventory>>;

/** Для запитів, які читають лише частину інвентаризації: чужої або видаленої для них не існує. */
export async function assertInventory(tx: Tx, ctx: RequestContext, id: string): Promise<void> {
  assertVisible(ctx);
  if (!(await tx.inventoryCount.findFirst({ where: { id }, select: { id: true } }))) throw notFound("Інвентаризацію");
}

export async function inventorySummary(tx: Tx, ctx: RequestContext, id: string) {
  const rows = await tx.$queryRaw<
    {
      items: number;
      counted: number;
      different: number;
      surplus_quantity: Prisma.Decimal;
      shortage_quantity: Prisma.Decimal;
      surplus_value: Prisma.Decimal;
      shortage_value: Prisma.Decimal;
    }[]
  >(summarySql(ctx.tenantId, id));
  const summary = json(rows[0]!);
  return can(ctx, "costs.view") ? summary : { ...summary, surplus_value: null, shortage_value: null };
}

export async function listInventoryItems(
  tx: Tx,
  ctx: RequestContext,
  id: string,
  query: z.output<typeof inventoryItemsSchema>,
) {
  const filter = {
    all: Prisma.sql`true`,
    pending: Prisma.sql`i.counted_quantity IS NULL`,
    counted: Prisma.sql`i.counted_quantity IS NOT NULL`,
    different: Prisma.sql`i.counted_quantity <> i.expected_quantity`,
  }[query.filter];
  const rows = await tx.$queryRaw<
    {
      variant_id: string;
      product_name: string;
      unit: Unit;
      sku: string;
      barcode: string | null;
      color: string | null;
      size: string | null;
      model: string | null;
      configuration: string | null;
      storage_location: string | null;
      expected_quantity: Prisma.Decimal;
      counted_quantity: Prisma.Decimal | null;
      difference_cost: Prisma.Decimal | null;
      thumb_id: string | null;
      total_rows: number;
    }[]
  >`
    SELECT i.variant_id, p.name AS product_name, p.unit::text AS unit, v.sku, v.barcode, v.color, v.size, v.model, v.configuration, v.storage_location,
      i.expected_quantity, i.counted_quantity, COALESCE(i.difference_cost, ROUND((i.counted_quantity - i.expected_quantity) * i.unit_cost, 4)) AS difference_cost,
      (SELECT a.id FROM attachments a WHERE a.tenant_id = p.tenant_id AND a.product_id = p.id ORDER BY a.sort_order, a.id LIMIT 1) AS thumb_id, COUNT(*) OVER ()::int AS total_rows
    FROM inventory_items i JOIN product_variants v ON v.id = i.variant_id JOIN products p ON p.id = v.product_id
    WHERE i.tenant_id = ${ctx.tenantId}::uuid AND i.count_id = ${id}::uuid AND ${filter} AND ${matchesSearch(query.q, Prisma.sql`v.search_text`)}
    ORDER BY v.storage_location COLLATE "uk-x-icu" NULLS LAST, p.name COLLATE "uk-x-icu", v.sort_order, v.id
    LIMIT ${INVENTORY_PAGE_SIZE} OFFSET ${(query.page - 1) * INVENTORY_PAGE_SIZE}`;
  const showCosts = can(ctx, "costs.view");
  return {
    total: rows[0]?.total_rows ?? 0,
    items: json(rows).map((row) => ({ ...row, difference_cost: showCosts ? row.difference_cost : null })),
  };
}
export type InventoryItemRow = Awaited<ReturnType<typeof listInventoryItems>>["items"][number];
