import { ChevronRight, ReceiptText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChartCard } from "@/components/charts/chart-card";
import { chartPoints } from "@/components/charts/chart-points";
import { RankedBars } from "@/components/charts/ranked-bars";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader, Row, Rows, Section, Stack } from "@/components/layout/page";
import { PeriodTabs } from "@/components/list/period";
import { withParams } from "@/components/list/pagination";
import { ProductThumb } from "@/components/product-thumb";
import { NotificationsBell } from "@/components/shell/unread";
import { Button } from "@/components/ui/button";
import { FirstSteps } from "@/features/dashboard/first-steps";
import { ProfitSummary } from "@/features/dashboard/profit-summary";
import { QuickActions } from "@/features/dashboard/quick-actions";
import { methodsLabel } from "@/features/sales/sale-status";
import { StockSummary } from "@/features/stock/stock-summary";
import { SALES_FORMS, formatCount, formatMoney, formatPercent, formatQuantity, formatTime } from "@/lib/format";
import { type Period, resolvePeriod } from "@/lib/period";
import { comparisonLabel } from "@/lib/period-label";
import { type RequestContext, can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { type DashboardData, loadDashboard, loadSetup } from "@/server/services/dashboard";
import { listSales } from "@/server/services/sales";

export const metadata: Metadata = { title: "Головна" };

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const ctx = await requirePage();
  const params = await searchParams;
  const text = (value: string | string[] | undefined): string | undefined =>
    typeof value === "string" ? value : undefined;
  const period = resolvePeriod(
    { period: text(params.period), from: text(params.from), to: text(params.to) },
    ctx.settings.timezone,
    new Date(),
    "today",
  );
  const dashboard = can(ctx, "dashboard.view");
  const analytics = dashboard && can(ctx, "sales.viewAll");
  const [data, setup] = await Promise.all([dashboard ? loadDashboard(ctx, period) : null, loadSetup(ctx)]);

  return (
    <>
      <PageHeader title="Головна" actions={<NotificationsBell className="-mr-2 lg:hidden" />}>
        {analytics && <PeriodTabs value={period} fallback="today" />}
      </PageHeader>
      <Stack>
        {!setup.sales && <FirstSteps setup={setup} permissions={ctx.permissions} />}
        {!analytics && <OwnSales ctx={ctx} />}
        {data?.current && setup.sales && (
          <ProfitSummary
            current={data.current}
            previous={data.previous}
            comparison={comparisonLabel(period, ctx.settings.timezone)}
          />
        )}
        {analytics && <QuickActions permissions={ctx.permissions} className="lg:hidden" />}
        {data?.stock && setup.products && (
          <Section title="Склад зараз" flush className="[&>div]:border-0">
            <StockSummary totals={data.stock} pathname={can(ctx, "products.view") ? "/products" : "/stock"} />
          </Section>
        )}
        {data && analytics && setup.sales && <Analytics data={data} period={period} timezone={ctx.settings.timezone} />}
      </Stack>
    </>
  );
}

function Analytics({ data, period, timezone }: { data: DashboardData; period: Period; timezone: string }) {
  const points = chartPoints(data.series, period, timezone);
  const finance = data.current?.profit !== null;
  const hourly = period.granularity === "hour";
  const by = { hour: "за годинами", day: "за днями", month: "за місяцями" }[period.granularity];
  const params = {
    period: period.key === "30d" ? undefined : period.key,
    from: period.key === "custom" ? period.from : undefined,
    to: period.key === "custom" ? period.to : undefined,
  };
  const report = (path: string, sort?: string) => (
    <Button asChild variant="ghost" size="sm">
      <Link href={withParams(path, { ...params, sort })}>
        Звіт <ChevronRight />
      </Link>
    </Button>
  );
  const nothing = "За цей період продажів не було.";
  return (
    <div className="grid gap-5 xl:grid-cols-2 [&>section]:flex [&>section]:flex-col [&>section>div:last-child]:flex-1">
      <ChartCard title={`Виручка ${by}`} points={points} series={["revenue"]} kind="line" empty={nothing} />
      {finance && (
        // Витрати мають дату без години, тому погодинно показуємо лише валовий прибуток.
        <ChartCard
          title={hourly ? `Валовий прибуток ${by}` : `Прибуток ${by}`}
          points={points}
          series={hourly ? ["grossProfit"] : ["grossProfit", "netProfit"]}
          kind="line"
          empty="За цей період не було ні продажів, ні витрат."
        />
      )}
      <ChartCard title={`Кількість чеків ${by}`} points={points} series={["sales"]} kind="bar" empty={nothing} />
      <Section
        title="Виручка за категоріями"
        actions={finance && data.categories.length > 0 && report("/reports/categories")}
      >
        {data.categories.length > 0 ? (
          <RankedBars
            items={data.categories.slice(0, 6).map((item) => ({
              id: item.id ?? "none",
              name: item.name,
              value: item.revenue,
              text: formatMoney(item.revenue),
              detail: share(item.revenue, data.categories),
            }))}
          />
        ) : (
          <Nothing>{nothing}</Nothing>
        )}
      </Section>
      <Section
        title="Найпопулярніші товари"
        actions={finance && data.popular.length > 0 && report("/reports", "quantity")}
      >
        {data.popular.length > 0 ? (
          <RankedBars
            color="var(--foreground)"
            items={data.popular.map((item) => ({
              id: item.id,
              href: `/products/${item.id}`,
              name: item.name,
              value: item.quantity,
              text: formatQuantity(item.quantity, item.unit),
              detail: formatMoney(item.revenue),
              leading: <ProductThumb id={item.thumb_id} alt="" className="size-10" />,
            }))}
          />
        ) : (
          <Nothing>{nothing}</Nothing>
        )}
      </Section>
      {finance && (
        <Section title="Найприбутковіші товари" actions={data.profitable.length > 0 && report("/reports", "profit")}>
          {data.profitable.length > 0 ? (
            <RankedBars
              color="var(--chart-2)"
              items={data.profitable.map((item) => ({
                id: item.id,
                href: `/products/${item.id}`,
                name: item.name,
                value: item.profit,
                text: formatMoney(item.profit),
                detail: item.margin === null ? undefined : `маржа ${formatPercent(item.margin, { max: 0 })}`,
                leading: <ProductThumb id={item.thumb_id} alt="" className="size-10" />,
              }))}
            />
          ) : (
            <Nothing>Товарів із прибутком за цей період немає.</Nothing>
          )}
        </Section>
      )}
    </div>
  );
}

const Nothing = ({ children }: { children: React.ReactNode }) => (
  <p className="py-6 text-center text-xs text-muted-foreground">{children}</p>
);

function share(value: string, items: { revenue: string }[]): string {
  const total = items.reduce((sum, item) => sum + Number(item.revenue), 0);
  return total > 0 ? formatPercent((Number(value) / total) * 100, { max: 0 }) : "";
}

/** Працівник без доступу до звітів бачить власні продажі за сьогодні. */
async function OwnSales({ ctx }: { ctx: RequestContext }) {
  const { timezone } = ctx.settings;
  const today = resolvePeriod({ period: "today" }, timezone);
  const sells = can(ctx, "sales.create");
  const list = sells
    ? await withTenant(ctx.tenantId, (tx) =>
        listSales(tx, ctx, { q: "", page: 1, start: today.start, end: today.end }, 5),
      )
    : null;
  return (
    <>
      <QuickActions permissions={ctx.permissions} sell />
      {list && (
        <Section
          title="Ваші продажі сьогодні"
          description={
            list.count > 0 ? `${formatCount(list.count, SALES_FORMS)} на ${formatMoney(list.total)}` : undefined
          }
          actions={
            <Button asChild variant="ghost" size="sm">
              <Link href="/sales">
                Усі чеки <ChevronRight />
              </Link>
            </Button>
          }
          flush
        >
          {list.items.length > 0 ? (
            <Rows className="rounded-none border-0">
              {list.items.map((sale) => (
                <Row
                  key={sale.id}
                  href={`/sales/${sale.id}`}
                  title={
                    sale.items > 1 ? `${sale.first_item} та ще ${sale.items - 1}` : (sale.first_item ?? sale.number)
                  }
                  subtitle={`${formatTime(sale.sold_at, timezone)}, ${sale.number}`}
                  value={formatMoney(sale.total)}
                  detail={methodsLabel(sale.methods)}
                />
              ))}
            </Rows>
          ) : (
            <EmptyState icon={ReceiptText} title="Сьогодні продажів ще не було" className="py-8" />
          )}
        </Section>
      )}
    </>
  );
}
