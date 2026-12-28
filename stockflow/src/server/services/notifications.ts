import "server-only";
import { Prisma, type NotificationSeverity, type NotificationType } from "@/generated/prisma/client";
import { dec } from "@/lib/decimal";
import { formatQuantity, sentence, variantLabel } from "@/lib/format";
import type { PermissionKey } from "@/lib/permissions";
import type { Unit } from "@/lib/units";
import { json } from "@/server/api/json";
import type { RequestContext } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";

interface NewNotification {
  type: NotificationType;
  severity: NotificationSeverity;
  title: string;
  body: string;
  link?: string;
  /** Хто бачить сповіщення. Без дозволу бачать усі учасники організації. */
  permission?: PermissionKey;
  /**
   * Ключ проблеми. Поки проблему не розв'язано, друге сповіщення з тим самим ключем база не прийме.
   * Для разових подій (закупівлю отримано) ключем є сама подія.
   */
  key: string;
}

const SETTING_BY_TYPE: Record<NotificationType, keyof Prisma.SettingsGetPayload<object>> = {
  LOW_STOCK: "notifyLowStock",
  OUT_OF_STOCK: "notifyOutOfStock",
  SLOW_MOVING: "notifySlowMoving",
  OPERATION_FAILED: "notifyFailures",
  PURCHASE_RECEIVED: "notifyPurchases",
  INVENTORY_COMPLETED: "notifyInventory",
  SYSTEM: "notifySystem",
};

const loadSettings = (tx: Tx) => tx.settings.findFirstOrThrow();

export async function notify(tx: Tx, ctx: Pick<RequestContext, "tenantId">, notifications: NewNotification[]): Promise<void> {
  if (notifications.length === 0) return;
  const settings = await loadSettings(tx);
  const enabled = notifications.filter((n) => settings[SETTING_BY_TYPE[n.type]] === true);
  if (enabled.length === 0) return;
  await tx.notification.createMany({
    data: enabled.map((n) => ({
      tenantId: ctx.tenantId, type: n.type, severity: n.severity, title: n.title, body: n.body, link: n.link ?? null,
      permission: n.permission ?? null, activeKey: n.key,
    })),
    skipDuplicates: true,
  });
}

/** Проблема зникла: звільняє ключ, щоб наступного разу сповіщення з'явилося знову. */
async function resolve(tx: Tx, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await tx.notification.updateMany({ where: { activeKey: { in: keys } }, data: { activeKey: null, resolvedAt: new Date() } });
}

/** Після кожної зміни залишку: низький або нульовий залишок, рахуючи всі склади разом. */
export async function evaluateStockAlerts(tx: Tx, ctx: Pick<RequestContext, "tenantId">, variantIds: string[]): Promise<void> {
  const rows = await tx.$queryRaw<
    { id: string; product_id: string; name: string; unit: Unit; min_stock: Prisma.Decimal; total: Prisma.Decimal; color: string | null; size: string | null; model: string | null; configuration: string | null; active: string[] | null }[]
  >`
    SELECT v.id, v.product_id, p.name, p.unit::text AS unit, v.min_stock, v.color, v.size, v.model, v.configuration,
      COALESCE((SELECT SUM(b.quantity) FROM stock_balances b WHERE b.tenant_id = v.tenant_id AND b.variant_id = v.id), 0) AS total,
      (SELECT array_agg(n.active_key) FROM notifications n
        WHERE n.tenant_id = v.tenant_id AND n.active_key IN ('stock:out:' || v.id, 'stock:low:' || v.id, 'stock:slow:' || v.id)) AS active
    FROM product_variants v JOIN products p ON p.id = v.product_id
    WHERE v.id = ANY(${variantIds}::uuid[])`;

  const created: NewNotification[] = [];
  const solved: string[] = [];
  for (const row of rows) {
    const label = variantLabel(row);
    const name = `${row.name}${label ? ` (${label})` : ""}`;
    const total = dec(row.total);
    const minimum = dec(row.min_stock);
    const out = `stock:out:${row.id}`;
    const low = `stock:low:${row.id}`;
    const isOut = total.lessThanOrEqualTo(0);
    const isLow = !isOut && minimum.greaterThan(0) && total.lessThanOrEqualTo(minimum);
    const link = `/products/${row.product_id}`;
    const active = new Set(row.active ?? []);
    if (isOut && !active.has(out)) {
      created.push({ type: "OUT_OF_STOCK", severity: "CRITICAL", title: "Товар закінчився", body: sentence(`${name}: залишок ${formatQuantity(total, row.unit)}`), link, permission: "stock.view", key: out });
    }
    if (isLow && !active.has(low)) {
      created.push({ type: "LOW_STOCK", severity: "WARNING", title: "Низький залишок", body: sentence(`${name}: залишилося ${formatQuantity(total, row.unit)}, мінімум ${formatQuantity(minimum, row.unit)}`), link, permission: "stock.view", key: low });
    }
    if (!isOut && active.has(out)) solved.push(out);
    if (!isLow && active.has(low)) solved.push(low);
    if (active.has(`stock:slow:${row.id}`)) solved.push(`stock:slow:${row.id}`);
  }
  await resolve(tx, solved);
  await notify(tx, ctx, created);
}

/** Несподівана помилка сервера під час важливої дії. Одна незакрита помилка на кожну дію. */
export function notifyFailure(ctx: RequestContext, title: string, message: string): Promise<void> {
  return withTenant(ctx.tenantId, async (tx) => {
    await notify(tx, ctx, [
      {
        type: "OPERATION_FAILED", severity: "CRITICAL", title: `Не вдалося: ${title}`,
        body: `${message} Користувач: ${ctx.userName}.`, permission: "settings.manage", key: `failure:${title}:${new Date().toISOString().slice(0, 13)}`,
      },
    ]);
  });
}

const visible = (ctx: RequestContext) => Prisma.sql`(n.permission IS NULL OR n.permission = ANY(${[...ctx.permissions]}::text[]))`;

export async function unreadCount(tx: Tx, ctx: RequestContext): Promise<number> {
  const rows = await tx.$queryRaw<{ count: number }[]>`
    SELECT COUNT(*)::int AS count FROM notifications n
    WHERE n.tenant_id = ${ctx.tenantId}::uuid AND ${visible(ctx)} AND n.reminded_at > now() - interval '90 days'
      AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_id = ${ctx.userId}::uuid)`;
  return rows[0]?.count ?? 0;
}

const PAGE_SIZE = 30;

export function listNotifications(ctx: RequestContext, page: number, filter: "all" | "unread" | "active") {
  return withTenant(ctx.tenantId, async (tx) => {
    const read = Prisma.sql`EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_id = ${ctx.userId}::uuid)`;
    const where = Prisma.sql`n.tenant_id = ${ctx.tenantId}::uuid AND ${visible(ctx)}
      ${filter === "unread" ? Prisma.sql`AND NOT ${read}` : filter === "active" ? Prisma.sql`AND n.active_key IS NOT NULL AND n.type IN ('LOW_STOCK', 'OUT_OF_STOCK', 'SLOW_MOVING')` : Prisma.empty}`;
    const rows = await tx.$queryRaw<
      { id: string; type: NotificationType; severity: NotificationSeverity; title: string; body: string; link: string | null; reminded_at: Date; resolved_at: Date | null; is_read: boolean }[]
    >`
      SELECT n.id, n.type::text AS type, n.severity::text AS severity, n.title, n.body, n.link, n.reminded_at, n.resolved_at, ${read} AS is_read
      FROM notifications n WHERE ${where}
      ORDER BY n.reminded_at DESC, n.id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`;
    return { items: json(rows.slice(0, PAGE_SIZE)), hasMore: rows.length > PAGE_SIZE, unread: await unreadCount(tx, ctx) };
  });
}

export type NotificationItem = Awaited<ReturnType<typeof listNotifications>>["items"][number];

/** Позначає прочитаними вказані сповіщення або всі, які бачить користувач. */
export function markRead(ctx: RequestContext, ids: string[] | "all") {
  return withTenant(ctx.tenantId, async (tx) => {
    await tx.$executeRaw`
      INSERT INTO notification_reads (tenant_id, notification_id, user_id)
      SELECT n.tenant_id, n.id, ${ctx.userId}::uuid FROM notifications n
      WHERE n.tenant_id = ${ctx.tenantId}::uuid AND ${visible(ctx)}
        ${ids === "all" ? Prisma.empty : Prisma.sql`AND n.id = ANY(${ids}::uuid[])`}
      ON CONFLICT DO NOTHING`;
    return { unread: await unreadCount(tx, ctx) };
  });
}
