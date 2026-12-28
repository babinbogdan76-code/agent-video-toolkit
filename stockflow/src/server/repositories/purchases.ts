import "server-only";
import { Prisma, type PurchaseStatus } from "@/generated/prisma/client";
import type { Currency } from "@/lib/domain/currency";
import { normalizeSearch } from "@/lib/search";
import { likePattern } from "@/lib/search";
import type { PurchaseListQuery } from "@/lib/schemas/purchases";
import { json } from "@/server/api/json";
import type { RequestContext } from "@/server/auth/context";
import type { Tx } from "@/server/db/tenant";

export const PURCHASES_PAGE_SIZE = 30;

/**
 * Розрахунки за закупівлями: одна формула для списку, картки постачальника та фінансів.
 *
 * received: вартість фактично отриманого у валюті закупівлі (частка отриманого від повної вартості);
 * debt: заборгованість, тобто отримано, але не оплачено;
 * outstanding: скільки ще доведеться сплатити за всією замовленою закупівлею.
 */
export const purchaseBalances = (tenantId: string): Prisma.Sql => Prisma.sql`
  SELECT p.id, p.supplier_id, p.status, p.currency, p.exchange_rate, p.total, p.total_base, COALESCE(paid.amount, 0) AS paid,
    received.amount AS received,
    GREATEST(received.amount - COALESCE(paid.amount, 0), 0) AS debt,
    CASE WHEN p.status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED') THEN GREATEST(p.total - COALESCE(paid.amount, 0), 0) ELSE 0 END AS outstanding,
    GREATEST(COALESCE(paid.amount, 0) - CASE WHEN p.status IN ('CANCELLED', 'DRAFT') THEN 0 ELSE p.total END, 0) AS overpaid
  FROM purchases p
  CROSS JOIN LATERAL (
    SELECT CASE p.status
      WHEN 'RECEIVED' THEN p.total
      WHEN 'PARTIALLY_RECEIVED' THEN ROUND(p.total * p.received_base / NULLIF(p.total_base, 0), 2)
      ELSE 0 END AS amount
  ) received
  LEFT JOIN LATERAL (
    SELECT SUM(CASE pay.direction WHEN 'OUT' THEN pay.settled_amount ELSE -pay.settled_amount END) AS amount
    FROM payments pay WHERE pay.tenant_id = p.tenant_id AND pay.purchase_id = p.id AND pay.voided_at IS NULL
  ) paid ON true
  WHERE p.tenant_id = ${tenantId}::uuid`;

export async function listPurchases(
  tx: Tx,
  ctx: RequestContext,
  query: PurchaseListQuery,
  pageSize = PURCHASES_PAGE_SIZE,
) {
  const status =
    query.status === "ACTIVE"
      ? Prisma.sql`p.status IN ('ORDERED', 'PARTIALLY_RECEIVED')`
      : query.status === "UNPAID"
        ? Prisma.sql`b.outstanding > 0`
        : query.status
          ? Prisma.sql`p.status = ${query.status}::"PurchaseStatus"`
          : Prisma.sql`true`;
  const search = query.q
    ? Prisma.sql`(p.number ILIKE ${likePattern(query.q)} OR sf_normalize(s.name) LIKE ${likePattern(normalizeSearch(query.q))} OR sf_normalize(COALESCE(p.comment, '')) LIKE ${likePattern(normalizeSearch(query.q))})`
    : Prisma.sql`true`;
  const rows = await tx.$queryRaw<
    {
      id: string;
      number: string;
      status: PurchaseStatus;
      order_date: Date;
      expected_date: Date | null;
      currency: Currency;
      total: Prisma.Decimal;
      total_base: Prisma.Decimal;
      supplier_id: string;
      supplier_name: string;
      items: number;
      ordered: Prisma.Decimal;
      received: Prisma.Decimal;
      paid: Prisma.Decimal;
      outstanding: Prisma.Decimal;
      total_rows: number;
    }[]
  >`
    WITH b AS (${purchaseBalances(ctx.tenantId)})
    SELECT p.id, p.number, p.status::text AS status, p.order_date, p.expected_date, p.currency::text AS currency, p.total, p.total_base,
      s.id AS supplier_id, s.name AS supplier_name, i.items, i.ordered, i.received, b.paid, b.outstanding, COUNT(*) OVER ()::int AS total_rows
    FROM purchases p JOIN b ON b.id = p.id JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS items, SUM(pi.quantity) AS ordered, SUM(pi.received_quantity) AS received
      FROM purchase_items pi WHERE pi.tenant_id = p.tenant_id AND pi.purchase_id = p.id
    ) i ON true
    WHERE p.tenant_id = ${ctx.tenantId}::uuid AND ${status} AND ${search}
      AND ${query.supplier ? Prisma.sql`p.supplier_id = ${query.supplier}::uuid` : Prisma.sql`true`}
    ORDER BY p.order_date DESC, p.created_at DESC LIMIT ${pageSize} OFFSET ${(query.page - 1) * pageSize}`;
  return { total: rows[0]?.total_rows ?? 0, items: json(rows) };
}
export type PurchaseListItem = Awaited<ReturnType<typeof listPurchases>>["items"][number];

export async function purchaseBalance(tx: Tx, ctx: RequestContext, purchaseId: string) {
  const rows = await tx.$queryRaw<
    {
      paid: Prisma.Decimal;
      received: Prisma.Decimal;
      debt: Prisma.Decimal;
      outstanding: Prisma.Decimal;
      overpaid: Prisma.Decimal;
    }[]
  >`
    SELECT b.paid, b.received, b.debt, b.outstanding, b.overpaid FROM (${purchaseBalances(ctx.tenantId)}) b WHERE b.id = ${purchaseId}::uuid`;
  return json(rows[0]!);
}
