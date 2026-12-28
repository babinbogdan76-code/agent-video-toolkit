import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { DAYS_FORMS, formatCount, formatQuantity, sentence } from "@/lib/format";
import type { Unit } from "@/lib/units";
import type { RequestContext } from "@/server/auth/context";
import { dailyBackup } from "@/server/backup/backups";
import { type Tx, withTenant } from "@/server/db/tenant";
import { logger } from "@/server/logger";
import { purgeRateLimits } from "@/server/rate-limit";
import { lastSoldAt } from "@/server/repositories/stock";
import { MAX_AT_ONCE, fullName, namesAndMore, notify, resolve } from "@/server/services/notifications";

const INTERVAL = "20 hours";
const CHECK_EVERY_MS = 10 * 60_000;

/**
 * Щоденне обслуговування без окремого планувальника: його запускає перше за добу звернення користувача,
 * вже після відповіді. Час останнього запуску оновлюється окремою короткою транзакцією з перевіркою, тому
 * паралельні запити не виконають роботу двічі, а продажі не чекають на її завершення.
 */
export async function runDailyMaintenance(ctx: RequestContext): Promise<boolean> {
  const claimed = await withTenant(
    ctx.tenantId,
    (tx) => tx.$executeRaw`
    UPDATE settings SET last_maintenance_at = now()
    WHERE tenant_id = ${ctx.tenantId}::uuid
      AND (last_maintenance_at IS NULL OR last_maintenance_at < now() - ${Prisma.raw(`interval '${INTERVAL}'`)})`,
  );
  if (claimed === 0) return false;
  try {
    await withTenant(
      ctx.tenantId,
      async (tx) => {
        await verifyStock(tx, ctx);
        await detectSlowMoving(tx, ctx);
        await remind(tx, ctx);
        await tx.$executeRaw`DELETE FROM idempotency_keys WHERE tenant_id = ${ctx.tenantId}::uuid AND created_at < now() - interval '30 days'`;
        await tx.$executeRaw`DELETE FROM import_jobs WHERE tenant_id = ${ctx.tenantId}::uuid AND created_at < now() - interval '7 days'`;
        await tx.$executeRaw`DELETE FROM notifications WHERE tenant_id = ${ctx.tenantId}::uuid
          AND (active_key IS NULL OR type NOT IN ('LOW_STOCK', 'OUT_OF_STOCK', 'SLOW_MOVING')) AND reminded_at < now() - interval '180 days'`;
      },
      { timeout: 60_000 },
    );
  } catch (error) {
    // Наступна перевірка спробує ще раз, а не чекатиме до завтра.
    await withTenant(ctx.tenantId, (tx) => tx.settings.updateMany({ data: { lastMaintenanceAt: null } }));
    throw error;
  }
  await purgeRateLimits();
  return true;
}

const nextCheck = new Map<string, number>();

/**
 * Усі щоденні роботи: after(dailyJobs(ctx)). Їх запускає відкриття сторінки та регулярний запит сповіщень, тож
 * застосунок, який тижнями не перезавантажують на телефоні, теж отримує обслуговування і резервні копії.
 */
export const dailyJobs = (ctx: RequestContext) => async (): Promise<void> => {
  if (Date.now() < (nextCheck.get(ctx.tenantId) ?? 0)) return;
  nextCheck.set(ctx.tenantId, Date.now() + CHECK_EVERY_MS);
  await runDailyMaintenance(ctx).catch((error: unknown) => logger.error("Щоденне обслуговування не завершено", error));
  await dailyBackup().catch((error: unknown) =>
    logger.error("Не вдалося перевірити, чи потрібна резервна копія", error),
  );
};

/** Залишки щодня звіряються з журналом рухів. У справній системі розбіжностей немає, тому про першу ж власник дізнається одразу. */
async function verifyStock(tx: Tx, ctx: Pick<RequestContext, "tenantId">): Promise<void> {
  const [row] = await tx.$queryRaw<
    { count: number }[]
  >`SELECT COUNT(*)::int AS count FROM sf_stock_mismatches(${ctx.tenantId}::uuid)`;
  if (!row || row.count === 0) return;
  logger.error("Залишки не збігаються з журналом рухів", new Error(`Позицій: ${row.count}`), {
    tenantId: ctx.tenantId,
  });
  await notify(tx, ctx, [
    {
      type: "SYSTEM",
      severity: "CRITICAL",
      title: "Залишки не збігаються з журналом",
      body: `Позицій із розбіжністю: ${row.count}. Перевірка обліку покаже різницю і відновить залишки за журналом.`,
      link: "/settings/integrity",
      permission: "settings.manage",
      key: `integrity:${new Date().toISOString().slice(0, 10)}`,
    },
  ]);
}

const SLOW_TOGETHER = "stock:slow:many";

/**
 * Товар є на складі, але останній продаж (або перше надходження) був давніше за налаштовану кількість днів.
 * Коли таких товарів багато, замість окремих сповіщень діє одне спільне: щодня в ньому оновлюється перелік.
 */
export async function detectSlowMoving(tx: Tx, ctx: Pick<RequestContext, "tenantId">): Promise<void> {
  const { slowMovingDays, notifySlowMoving } = await tx.settings.findFirstOrThrow();
  if (!notifySlowMoving) return;
  const rows = await tx.$queryRaw<
    {
      id: string;
      product_id: string;
      name: string;
      unit: Unit;
      total: Prisma.Decimal;
      days: number;
      found: number;
      color: string | null;
      size: string | null;
      model: string | null;
      configuration: string | null;
    }[]
  >`
    WITH stock AS (
      SELECT b.variant_id, SUM(b.quantity) AS total FROM stock_balances b
      WHERE b.tenant_id = ${ctx.tenantId}::uuid GROUP BY b.variant_id HAVING SUM(b.quantity) > 0
    )
    SELECT v.id, v.product_id, p.name, p.unit::text AS unit, s.total, v.color, v.size, v.model, v.configuration,
      EXTRACT(DAY FROM now() - activity.at)::int AS days, COUNT(*) OVER ()::int AS found
    FROM stock s
    JOIN product_variants v ON v.id = s.variant_id AND v.archived_at IS NULL
    JOIN products p ON p.id = v.product_id AND p.archived_at IS NULL
    CROSS JOIN LATERAL (SELECT ${lastSoldAt(ctx.tenantId, Prisma.sql`v.id`)} AS at) activity
    WHERE activity.at < now() - make_interval(days => ${slowMovingDays}::int)
    ORDER BY activity.at, v.id LIMIT ${MAX_AT_ONCE}`;
  const found = rows[0]?.found ?? 0;
  if (found > MAX_AT_ONCE) {
    const body = sentence(`Найдовше без продажів: ${namesAndMore(rows.map(fullName), found)}`);
    const { count } = await tx.notification.updateMany({ where: { activeKey: SLOW_TOGETHER }, data: { body } });
    if (count > 0) return;
    await tx.notification.deleteMany({ where: { type: "SLOW_MOVING", activeKey: { not: null } } });
    await notify(tx, ctx, [
      {
        type: "SLOW_MOVING",
        severity: "INFO",
        title: "Товари довго не продаються",
        body,
        link: "/stock?stock=slow&sort=costDesc",
        permission: "stock.view",
        key: SLOW_TOGETHER,
      },
    ]);
    return;
  }
  await resolve(tx, [SLOW_TOGETHER]);
  await notify(
    tx,
    ctx,
    rows.map((row) => ({
      type: "SLOW_MOVING",
      severity: "INFO",
      title: "Товар довго не продається",
      body: sentence(
        `${fullName(row)}: ${formatCount(row.days, DAYS_FORMS)} без продажів, на складі ${formatQuantity(row.total, row.unit)}`,
      ),
      link: `/products/${row.product_id}`,
      permission: "stock.view",
      key: `stock:slow:${row.id}`,
    })),
  );
}

/** Нагадування не створює нового запису: незакрите сповіщення знову стає непрочитаним. */
async function remind(tx: Tx, ctx: Pick<RequestContext, "tenantId">): Promise<void> {
  const { reminderFrequency } = await tx.settings.findFirstOrThrow();
  if (reminderFrequency === "ONCE") return;
  const interval = Prisma.raw(reminderFrequency === "DAILY" ? "interval '20 hours'" : "interval '7 days'");
  await tx.$executeRaw`
    WITH due AS (
      UPDATE notifications SET reminded_at = now()
      WHERE tenant_id = ${ctx.tenantId}::uuid AND active_key IS NOT NULL AND resolved_at IS NULL
        AND type IN ('LOW_STOCK', 'OUT_OF_STOCK', 'SLOW_MOVING') AND reminded_at < now() - ${interval}
      RETURNING id
    )
    DELETE FROM notification_reads r USING due WHERE r.notification_id = due.id`;
}
