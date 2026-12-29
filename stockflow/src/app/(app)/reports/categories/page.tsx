import { ChartColumn } from "lucide-react";
import type { Metadata } from "next";
import { RankedBars } from "@/components/charts/ranked-bars";
import { EmptyState } from "@/components/feedback/empty-state";
import { figureWidth } from "@/components/figure";
import { Section } from "@/components/layout/page";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ReportHeader } from "@/features/reports/report-header";
import { dec, sum } from "@/lib/decimal";
import { margin, markup } from "@/lib/domain/finance";
import { formatMoney, formatPercent } from "@/lib/format";
import { resolvePeriod } from "@/lib/period";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { categoryProfit } from "@/server/repositories/reports";

export const metadata: Metadata = { title: "Звіт за категоріями" };

export default async function CategoryReportPage({ searchParams }: PageProps<"/reports/categories">) {
  const ctx = await requirePage("finance.view");
  const params = await searchParams;
  const text = (value: string | string[] | undefined): string | undefined =>
    typeof value === "string" ? value : undefined;
  const period = resolvePeriod(
    { period: text(params.period), from: text(params.from), to: text(params.to) },
    ctx.settings.timezone,
  );
  const rows = await withTenant(ctx.tenantId, (tx) => categoryProfit(tx, ctx, period));
  const revenue = sum(rows.map((row) => row.revenue));
  const cost = sum(rows.map((row) => row.cost));
  const byProfit = [...rows].sort((a, b) => dec(b.profit).comparedTo(a.profit));

  return (
    <>
      <ReportHeader active="categories" period={period} canExport={can(ctx, "data.export")} />
      {rows.length > 0 ? (
        <div className="grid gap-5">
          <Section
            title="Валовий прибуток за категоріями"
            description="Підкатегорії входять до своєї основної категорії"
            className="lg:max-w-3xl"
          >
            <RankedBars
              color="var(--chart-2)"
              items={byProfit.map((row) => ({
                id: row.id ?? "none",
                name: row.name,
                value: row.profit,
                text: formatMoney(row.profit),
                detail: `маржа ${formatPercent(row.margin)}`,
              }))}
            />
          </Section>
          <div
            className="grid gap-3 lg:hidden"
            style={figureWidth(
              ...rows.flatMap((row) => [row.revenue, row.cost, row.profit].map((sum) => formatMoney(sum))),
            )}
          >
            {byProfit.map((row) => (
              <Section key={row.id ?? "none"} title={row.name}>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm tabular-nums">
                  {(
                    [
                      ["Виручка", formatMoney(row.revenue)],
                      ["Собівартість", formatMoney(row.cost)],
                      ["Валовий прибуток", formatMoney(row.profit)],
                      ["Націнка", formatPercent(row.markup)],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="@container">
                        <span className="block fit-sm font-semibold">{value}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </Section>
            ))}
          </div>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead className="w-full">Категорія</TableHead>
                  <TableHead numeric>Виручка</TableHead>
                  <TableHead numeric>Частка</TableHead>
                  <TableHead numeric from="medium">
                    Собівартість
                  </TableHead>
                  <TableHead numeric>Націнка</TableHead>
                  <TableHead numeric>Маржинальність</TableHead>
                  <TableHead numeric>Валовий прибуток</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {byProfit.map((row) => (
                  <TableRow key={row.id ?? "none"}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell numeric>{formatMoney(row.revenue)}</TableCell>
                    <TableCell numeric>
                      {revenue.greaterThan(0) ? formatPercent(dec(row.revenue).div(revenue).times(100)) : "–"}
                    </TableCell>
                    <TableCell numeric from="medium">
                      {formatMoney(row.cost)}
                    </TableCell>
                    <TableCell numeric>{formatPercent(row.markup)}</TableCell>
                    <TableCell numeric>{formatPercent(row.margin)}</TableCell>
                    <TableCell numeric className="font-semibold">
                      {formatMoney(row.profit)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <tr>
                  <TableCell>Разом</TableCell>
                  <TableCell numeric>{formatMoney(revenue)}</TableCell>
                  <TableCell numeric />
                  <TableCell numeric from="medium">
                    {formatMoney(cost)}
                  </TableCell>
                  <TableCell numeric>{formatPercent(markup(revenue, cost))}</TableCell>
                  <TableCell numeric>{formatPercent(margin(revenue, cost))}</TableCell>
                  <TableCell numeric>{formatMoney(revenue.minus(cost))}</TableCell>
                </tr>
              </TableFooter>
            </Table>
          </div>
        </div>
      ) : (
        <EmptyState
          icon={ChartColumn}
          title="За цей період продажів не було"
          description="Оберіть інший період: звіт рахується за проведеними чеками мінус повернення."
        />
      )}
    </>
  );
}
