import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { Currency } from "@/lib/domain/currency";
import { archivedName } from "@/lib/options";
import type { SupplierInput } from "@/lib/schemas/catalog";
import { likePattern, normalizeSearch } from "@/lib/search";
import { json } from "@/server/api/json";
import { audit, diffFields } from "@/server/audit";
import { type RequestContext, assertCan, can } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { conflict, notFound } from "@/server/errors";
import { purchaseBalances } from "@/server/repositories/purchases";

export const SUPPLIERS_PAGE_SIZE = 40;

export async function listSuppliers(
  tx: Tx,
  ctx: RequestContext,
  query: { q: string; archived: boolean; page: number },
) {
  const showMoney = can(ctx, "purchases.view");
  const rows = await tx.$queryRaw<
    {
      id: string;
      name: string;
      contact_name: string | null;
      phone: string | null;
      currency: Currency;
      product_count: number;
      purchase_count: number;
      purchased_base: Prisma.Decimal;
      debt_base: Prisma.Decimal;
      total_rows: number;
    }[]
  >`
    WITH b AS (${purchaseBalances(ctx.tenantId)}), totals AS (
      SELECT supplier_id, COUNT(*) FILTER (WHERE status NOT IN ('DRAFT', 'CANCELLED'))::int AS purchase_count,
        SUM(total_base) FILTER (WHERE status NOT IN ('DRAFT', 'CANCELLED')) AS purchased_base, SUM(ROUND(debt * exchange_rate, 2)) AS debt_base
      FROM b GROUP BY supplier_id
    )
    SELECT s.id, s.name, s.contact_name, s.phone, s.currency::text AS currency,
      (SELECT COUNT(*) FROM products p WHERE p.tenant_id = s.tenant_id AND p.supplier_id = s.id AND p.archived_at IS NULL)::int AS product_count,
      COALESCE(t.purchase_count, 0) AS purchase_count, COALESCE(t.purchased_base, 0) AS purchased_base, COALESCE(t.debt_base, 0) AS debt_base,
      COUNT(*) OVER ()::int AS total_rows
    FROM suppliers s LEFT JOIN totals t ON t.supplier_id = s.id
    WHERE s.tenant_id = ${ctx.tenantId}::uuid AND ${query.archived ? Prisma.sql`s.archived_at IS NOT NULL` : Prisma.sql`s.archived_at IS NULL`}
      AND ${query.q ? Prisma.sql`sf_normalize(concat_ws(' ', s.name, s.contact_name, s.phone, s.email)) LIKE ${likePattern(normalizeSearch(query.q))}` : Prisma.sql`true`}
    ORDER BY s.name COLLATE "uk-x-icu", s.id LIMIT ${SUPPLIERS_PAGE_SIZE} OFFSET ${(query.page - 1) * SUPPLIERS_PAGE_SIZE}`;
  return {
    total: rows[0]?.total_rows ?? 0,
    items: json(rows).map((row) => ({
      ...row,
      purchased_base: showMoney ? row.purchased_base : null,
      debt_base: showMoney ? row.debt_base : null,
    })),
  };
}
export type SupplierListItem = Awaited<ReturnType<typeof listSuppliers>>["items"][number];

interface SupplierOption {
  id: string;
  name: string;
  currency: Currency;
  archived: boolean;
}

/** Постачальники для вибору. `selected`: уже вибраний, він лишається у списку навіть з архіву. */
export async function supplierOptions(tx: Tx, selected?: string | null): Promise<SupplierOption[]> {
  const rows = await tx.supplier.findMany({
    where: selected ? { OR: [{ archivedAt: null }, { id: selected }] } : { archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, currency: true, archivedAt: true },
  });
  return rows.map(({ archivedAt, name, ...row }) => ({
    ...row,
    name: archivedAt ? archivedName(name) : name,
    archived: archivedAt !== null,
  }));
}

/** Картка постачальника. Суми закупівель і борг рахуються окремо за кожною валютою та разом у базовій. */
export async function getSupplier(tx: Tx, ctx: RequestContext, id: string) {
  const supplier = await tx.supplier.findFirst({
    where: { id },
    include: { _count: { select: { products: { where: { archivedAt: null } } } } },
  });
  if (!supplier) throw notFound("Постачальника");
  const totals = can(ctx, "purchases.view")
    ? await tx.$queryRaw<
        {
          currency: Currency;
          purchases: number;
          total: Prisma.Decimal;
          paid: Prisma.Decimal;
          debt: Prisma.Decimal;
          outstanding: Prisma.Decimal;
          total_base: Prisma.Decimal;
          debt_base: Prisma.Decimal;
        }[]
      >`
        SELECT b.currency::text AS currency, COUNT(*)::int AS purchases, SUM(b.total) AS total, SUM(b.paid) AS paid, SUM(b.debt) AS debt, SUM(b.outstanding) AS outstanding,
          SUM(b.total_base) AS total_base, SUM(ROUND(b.debt * b.exchange_rate, 2)) AS debt_base
        FROM (${purchaseBalances(ctx.tenantId)}) b
        WHERE b.supplier_id = ${id}::uuid AND b.status NOT IN ('DRAFT', 'CANCELLED')
        GROUP BY b.currency ORDER BY b.currency`
    : null;
  return json({ ...supplier, totals });
}
export type SupplierDetails = Awaited<ReturnType<typeof getSupplier>>;

export async function createSupplier(ctx: RequestContext, input: SupplierInput) {
  assertCan(ctx, "suppliers.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const supplier = await tx.supplier.create({
      data: { ...input, tenantId: ctx.tenantId },
      select: { id: true, name: true, currency: true },
    });
    await audit(tx, ctx, {
      action: "supplier.create",
      entityType: "supplier",
      entityId: supplier.id,
      summary: `Додано постачальника «${input.name}»`,
    });
    return supplier;
  });
}

export async function updateSupplier(ctx: RequestContext, id: string, input: SupplierInput) {
  assertCan(ctx, "suppliers.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const before = await tx.supplier.findFirst({ where: { id } });
    if (!before) throw notFound("Постачальника");
    const changes = diffFields(before, input);
    if (changes) {
      await tx.supplier.update({ where: { id }, data: input, select: { id: true } });
      await audit(tx, ctx, {
        action: "supplier.update",
        entityType: "supplier",
        entityId: id,
        summary: `Змінено постачальника «${input.name}»`,
        changes,
      });
    }
    return { id };
  });
}

export async function setSupplierArchived(ctx: RequestContext, id: string, archived: boolean) {
  assertCan(ctx, "suppliers.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const supplier = await tx.supplier.findFirst({ where: { id }, select: { name: true } });
    if (!supplier) throw notFound("Постачальника");
    await tx.supplier.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: archived ? "supplier.archive" : "supplier.restore",
      entityType: "supplier",
      entityId: id,
      summary: `${archived ? "Архівовано" : "Відновлено"} постачальника «${supplier.name}»`,
    });
    return { ok: true };
  });
}

export async function deleteSupplier(ctx: RequestContext, id: string) {
  assertCan(ctx, "suppliers.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const supplier = await tx.supplier.findFirst({
      where: { id },
      include: { _count: { select: { products: true, purchases: true, expenses: true, costCalculations: true } } },
    });
    if (!supplier) throw notFound("Постачальника");
    if (Object.values(supplier._count).some((count) => count > 0)) {
      throw conflict(
        "За постачальником є товари, закупівлі або витрати. Перенесіть його в архів, історія збережеться.",
      );
    }
    await tx.supplier.delete({ where: { id }, select: { id: true } });
    await audit(tx, ctx, {
      action: "supplier.delete",
      entityType: "supplier",
      entityId: id,
      summary: `Видалено постачальника «${supplier.name}»`,
    });
    return { ok: true };
  });
}
