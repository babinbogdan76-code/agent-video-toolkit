import { ChevronRight, Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChartCard } from "@/components/charts/chart-card";
import { chartPoints } from "@/components/charts/chart-points";
import { DownloadButton } from "@/components/download-button";
import { Columns, PageHeader, Section, Stack } from "@/components/layout/page";
import { Split } from "@/components/layout/split";
import { LinkPressed } from "@/components/list/link-pressed";
import { withParams } from "@/components/list/pagination";
import { PeriodTabs } from "@/components/list/period";
import { Button } from "@/components/ui/button";
import { Ratio, Statement } from "@/features/finance/statement";
import { dec } from "@/lib/decimal";
import { formatMoney, formatPercent } from "@/lib/format";
import { resolvePeriod } from "@/lib/period";
import { comparisonLabel } from "@/lib/period-label";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { cashFlow, expensesByCategory, obligations, profitReport, profitSeries } from "@/server/repositories/reports";
import { stockTotals } from "@/server/repositories/stock";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Фінанси" };

export default async function FinancePage({ searchParams }: PageProps<"/finance">) {
  const ctx = await requirePage("finance.view");
  const params = await searchParams;
  const text = (value: string | string[] | undefined): string | undefined =>
    typeof value === "string" ? value : undefined;
  const { timezone } = ctx.settings;
  const period = resolvePeriod({ period: text(params.period), from: text(params.from), to: text(params.to) }, timezone);
  const { report, before, series, expenses, cash, debts, stock } = await withTenant(ctx.tenantId, async (tx) => ({
    report: await profitReport(tx, ctx, period),
    before: await profitReport(tx, ctx, period.previous),
    series: await profitSeries(tx, ctx, period),
    expenses: await expensesByCategory(tx, ctx, period),
    cash: await cashFlow(tx, ctx, period),
    debts: await obligations(tx, ctx),
    stock: await stockTotals(tx, ctx),
  }));
  const points = chartPoints(series, period, timezone);
  const hourly = period.granularity === "hour";
  const by = { hour: "за годинами", day: "за днями", month: "за місяцями" }[period.granularity];
  const range = {
    period: period.key === "30d" ? undefined : period.key,
    from: period.key === "custom" ? period.from : undefined,
    to: period.key === "custom" ? period.to : undefined,
  };
  const periodParams = { ...range, period: period.key };
  const damaged = dec(report.damagedCost);
  const losses = dec(report.stockLosses);
  const adjustments = dec(report.adjustments);

  return (
    <>
      <PageHeader
        title="Фінанси"
        actions={
          can(ctx, "data.export") && (
            <DownloadButton
              url={withParams("/api/export/report-profit", { ...periodParams, format: "xlsx" })}
              className="max-lg:size-11 max-lg:px-0"
              aria-label="Завантажити звіт у Excel"
            >
              <Download /> <span className="max-lg:hidden">Excel</span>
            </DownloadButton>
          )
        }
      >
        <PeriodTabs value={period} />
      </PageHeader>
      <Columns>
        <Stack>
          <Section title="Звіт про прибуток">
            <Statement
              lines={[
                { label: "Продажі до знижок", value: report.subtotal },
                { label: "Знижки", value: report.discounts, sign: "−" },
                { label: "Повернення", value: report.refundsTotal, sign: "−" },
                { label: "Виручка", value: report.revenue, previous: before.revenue, sign: "=", level: "total" },
                {
                  label: "Собівартість проданих товарів",
                  value: report.costOfGoods,
                  sign: "−",
                  hint: damaged.greaterThan(0)
                    ? `З них ${formatMoney(damaged)} за пошкоджений і бракований товар, який повернули покупці`
                    : "За цінами на момент кожного продажу",
                },
                {
                  label: "Валовий прибуток",
                  value: report.grossProfit,
                  previous: before.grossProfit,
                  sign: "=",
                  level: "total",
                },
                {
                  label: "Операційні витрати",
                  value: report.operatingExpenses,
                  sign: "−",
                  parts: expenses
                    .filter((item) => item.is_operating)
                    .map((item) => ({
                      id: item.id,
                      value: item.amount,
                      label: (
                        <Link
                          href={withParams("/expenses", { ...periodParams, category: item.id })}
                          prefetch={false}
                          className="underline decoration-border underline-offset-4 hover:decoration-foreground"
                        >
                          {item.name}
                        </Link>
                      ),
                    })),
                },
                {
                  label: "Втрати запасів",
                  value: report.stockLosses,
                  sign: "−",
                  hint: losses.isNegative()
                    ? "Надлишки перевищили списання та недостачі, тому сума від'ємна"
                    : "Списання та недостачі після інвентаризації",
                },
                {
                  label: "Чистий операційний прибуток",
                  value: report.netProfit,
                  previous: before.netProfit,
                  sign: "=",
                  level: "result",
                },
              ]}
            />
            <p className="mt-3 border-t pt-3 text-xs text-pretty text-muted-foreground">
              {comparisonLabel(period)}. Оплата товару постачальнику не є витратою в цьому звіті: її вже враховано в
              собівартості проданого.
              {!adjustments.isZero() &&
                ` Ручні коригування залишків на ${formatMoney(adjustments, "UAH", { sign: true })} на прибуток не впливають.`}
            </p>
          </Section>
          <ChartCard
            title={hourly ? `Валовий прибуток ${by}` : `Прибуток ${by}`}
            points={points}
            series={hourly ? ["grossProfit"] : ["grossProfit", "netProfit"]}
            kind="line"
            empty="За цей період не було ні продажів, ні витрат."
          />
          <Section
            title="Показники"
            actions={
              <Button asChild variant="ghost" size="sm">
                <Link href={withParams("/reports", range)}>
                  Товари та категорії <ChevronRight />
                </Link>
              </Button>
            }
          >
            <dl className="grid grid-cols-2 gap-x-5 gap-y-4 md:grid-cols-4">
              <Ratio label="Націнка" value={formatPercent(report.markup)} hint="Валовий прибуток до собівартості" />
              <Ratio label="Маржинальність" value={formatPercent(report.margin)} hint="Валовий прибуток у виручці" />
              <Ratio
                label="Рентабельність"
                value={formatPercent(report.profitability)}
                hint="Чистий прибуток у виручці"
              />
              <Ratio label="Середній чек" value={formatMoney(report.averageCheck)} hint="Сума чеків на їх кількість" />
            </dl>
          </Section>
        </Stack>
        <Stack>
          <Section title="Рух грошей">
            <Statement
              lines={[
                {
                  label: "Надходження",
                  value: cash.incoming,
                  sign: "+",
                  parts: [
                    { id: "sales", label: "Оплата чеків", value: cash.sales },
                    ...(dec(cash.purchase_refunds).greaterThan(0)
                      ? [{ id: "supplier", label: "Повернення від постачальників", value: cash.purchase_refunds }]
                      : []),
                  ],
                },
                {
                  label: "Виплати",
                  value: cash.outgoing,
                  sign: "−",
                  parts: [
                    { id: "purchases", label: "Закупівельні платежі", value: cash.purchases },
                    { id: "expenses", label: "Витрати", value: cash.expenses },
                    { id: "refunds", label: "Повернення покупцям", value: cash.refunds },
                  ],
                },
                {
                  label: "Різниця",
                  value: cash.net,
                  sign: "=",
                  level: "total",
                  parts: [
                    { id: "cash", label: "Готівка", value: cash.cash },
                    { id: "cashless", label: "Безготівка", value: cash.cashless },
                  ],
                },
              ]}
            />
            <p className="mt-3 border-t pt-3 text-xs text-pretty text-muted-foreground">
              Коли гроші справді надійшли чи пішли. З прибутком ця сума не збігається: закуплений товар стає витратою
              лише після продажу.
            </p>
          </Section>
          <Section title="Розрахунки зараз" flush>
            <ul className="divide-y">
              <Obligation
                href={can(ctx, "purchases.view") ? "/purchases?status=UNPAID" : undefined}
                label="Заборгованість постачальникам"
                hint="Товар отримано, але ще не оплачено"
                value={debts.debt}
                alert
              />
              <Obligation
                href={can(ctx, "purchases.view") ? "/purchases?status=UNPAID" : undefined}
                label="Непогашені платежі за закупівлями"
                hint="Разом із замовленим, що ще в дорозі"
                value={debts.outstanding}
              />
              <Obligation
                href="/expenses?paid=no"
                label="Неоплачені витрати"
                hint="Записані без оплати"
                value={debts.unpaid_expenses}
                alert
              />
              {dec(debts.overpaid).greaterThan(0) && (
                <Obligation
                  label="Переплачено постачальникам"
                  hint="Оплачено більше, ніж коштує закупівля"
                  value={debts.overpaid}
                />
              )}
              {stock.cost !== null && (
                <Obligation
                  href={can(ctx, "stock.view") ? "/stock" : undefined}
                  label="Вартість залишків"
                  hint="Гроші, вкладені в товар на складі"
                  value={stock.cost}
                />
              )}
            </ul>
          </Section>
        </Stack>
      </Columns>
    </>
  );
}

function Obligation({
  href,
  label,
  hint,
  value,
  alert,
}: {
  href?: string;
  label: string;
  hint: string;
  value: string;
  alert?: boolean;
}) {
  const content = (
    <>
      <Split
        as="span"
        className="items-center"
        end={
          <span
            className={cn(
              "font-semibold whitespace-nowrap tabular-nums",
              alert && dec(value).greaterThan(0) && "text-warning",
            )}
          >
            {formatMoney(value)}
          </span>
        }
      >
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </Split>
      {href && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
    </>
  );
  const layout = "flex min-h-14 items-center gap-2.5 px-4 py-2.5";
  return (
    <li className="relative">
      {href ? (
        <Link
          href={href}
          prefetch={false}
          className={cn(layout, "transition-colors hover:bg-accent/60 active:bg-accent")}
        >
          {content}
          <LinkPressed />
        </Link>
      ) : (
        <div className={layout}>{content}</div>
      )}
    </li>
  );
}
