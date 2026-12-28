import "server-only";
import type { Period } from "@/lib/period";
import { type RequestContext, assertCan, can } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { categoryProfit, productProfit, profitReport, profitSeries } from "@/server/repositories/reports";
import { stockTotals } from "@/server/repositories/stock";

/**
 * Дані головної панелі. Показники, на які користувач не має дозволу, не обчислюються і не передаються:
 * менеджер бачить продажі та залишки, прибуток і витрати бачить лише той, кому відкрито фінанси.
 */
export async function loadDashboard(ctx: RequestContext, period: Period) {
  assertCan(ctx, "dashboard.view");
  const sales = can(ctx, "sales.viewAll");
  const finance = can(ctx, "finance.view");
  return withTenant(ctx.tenantId, async (tx) => {
    const [stock, current, previous, series, popular, profitable, categories] = [
      can(ctx, "stock.view") ? await stockTotals(tx, ctx) : null,
      sales ? await profitReport(tx, ctx, period) : null,
      sales ? await profitReport(tx, ctx, period.previous) : null,
      sales ? await profitSeries(tx, ctx, period) : [],
      sales ? await productProfit(tx, ctx, period, { sort: "quantity", limit: 5 }) : null,
      finance ? await productProfit(tx, ctx, period, { sort: "profit", limit: 5 }) : null,
      sales ? await categoryProfit(tx, ctx, period) : [],
    ];
    const visible = (report: typeof current) =>
      report && {
        revenue: report.revenue,
        salesCount: report.salesCount,
        averageCheck: report.averageCheck,
        returnsCount: report.returnsCount,
        profit: finance
          ? {
              cost: report.costOfGoods,
              gross: report.grossProfit,
              net: report.netProfit,
              expenses: report.expenses,
              operating: report.operatingExpenses,
              losses: report.stockLosses,
            }
          : null,
      };
    return {
      stock,
      current: visible(current),
      previous: visible(previous),
      series: series.map((point) => (finance ? point : { ...point, grossProfit: null, netProfit: null })),
      popular: (popular?.items ?? [])
        .filter((item) => Number(item.quantity) > 0)
        .map(({ id, name, unit, quantity, revenue, thumb_id }) => ({ id, name, unit, quantity, revenue, thumb_id })),
      profitable: (profitable?.items ?? [])
        .filter((item) => Number(item.profit) > 0)
        .map(({ id, name, profit, margin, thumb_id }) => ({ id, name, profit, margin, thumb_id })),
      categories: categories
        .filter((item) => Number(item.revenue) > 0)
        .map(({ id, name, revenue }) => ({ id, name, revenue })),
    };
  });
}
export type DashboardData = Awaited<ReturnType<typeof loadDashboard>>;

/** Що вже зроблено в новій організації: поки не проведено першого продажу, головна підказує наступний крок. */
export const loadSetup = (ctx: RequestContext) =>
  withTenant(ctx.tenantId, async (tx) => {
    const rows = await tx.$queryRaw<{ products: boolean; stock: boolean; sales: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM products WHERE tenant_id = ${ctx.tenantId}::uuid) AS products,
        EXISTS (SELECT 1 FROM stock_movements WHERE tenant_id = ${ctx.tenantId}::uuid) AS stock,
        EXISTS (SELECT 1 FROM sales WHERE tenant_id = ${ctx.tenantId}::uuid) AS sales`;
    return rows[0]!;
  });
export type SetupState = Awaited<ReturnType<typeof loadSetup>>;
