import { ChartColumn } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { EmptyState } from "@/components/feedback/empty-state";
import { Rows } from "@/components/layout/page";
import { Split } from "@/components/layout/split";
import { Filters } from "@/components/list/filters";
import { LinkPressed } from "@/components/list/link-pressed";
import { Pagination } from "@/components/list/pagination";
import { ProductThumb } from "@/components/product-thumb";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ReportHeader, periodParams } from "@/features/reports/report-header";
import { PRODUCTS_FORMS, formatCount, formatMoney, formatPercent, formatQuantity } from "@/lib/format";
import { resolvePeriod } from "@/lib/period";
import { page } from "@/lib/schemas/common";
import { cn, wrapLong } from "@/lib/utils";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { productProfit, productSortKeys } from "@/server/repositories/reports";

export const metadata: Metadata = { title: "Звіт за товарами" };

const PAGE_SIZE = 30;
const SORT_LABELS = {
  profit: "За прибутком",
  revenue: "За виручкою",
  quantity: "За кількістю",
  margin: "За маржинальністю",
} as const;
const querySchema = z.object({
  sort: z.enum(productSortKeys).catch("profit"),
  period: z.string().max(20).optional().catch(undefined),
  from: z.string().max(10).optional().catch(undefined),
  to: z.string().max(10).optional().catch(undefined),
  page,
});

export default async function ProductReportPage({ searchParams }: PageProps<"/reports">) {
  const ctx = await requirePage("finance.view");
  const query = querySchema.parse(await searchParams);
  const period = resolvePeriod(query, ctx.settings.timezone);
  const report = await withTenant(ctx.tenantId, (tx) =>
    productProfit(tx, ctx, period, { sort: query.sort, limit: PAGE_SIZE, offset: (query.page - 1) * PAGE_SIZE }),
  );

  return (
    <>
      <ReportHeader active="products" period={period} canExport={can(ctx, "data.export")} />
      {report.items.length > 0 ? (
        <>
          <div className="mb-2 flex min-h-11 items-center justify-between gap-3 px-1">
            <p className="text-xs text-muted-foreground">
              {formatCount(report.total, PRODUCTS_FORMS)} з продажами за період
            </p>
            <Filters
              fields={[
                {
                  name: "sort",
                  label: "Порядок",
                  options: (Object.entries(SORT_LABELS) as [string, string][]).map(([value, label]) => ({
                    value,
                    label,
                  })),
                },
              ]}
            />
          </div>
          <Rows className="lg:hidden">
            {report.items.map((item) => (
              <li key={item.id} className="relative">
                <Link
                  href={`/products/${item.id}`}
                  prefetch={false}
                  className="flex gap-3 px-4 py-3 transition-colors active:bg-accent"
                >
                  <ProductThumb id={item.thumb_id} alt="" className="size-11" />
                  <span className="min-w-0 flex-1">
                    <Split
                      as="span"
                      className="items-baseline"
                      end={
                        <span className="font-semibold whitespace-nowrap tabular-nums">{formatMoney(item.profit)}</span>
                      }
                    >
                      <span className="line-clamp-2 font-medium break-words">{item.name}</span>
                    </Split>
                    <span className="mt-0.5 flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground tabular-nums">
                      <span>
                        {formatQuantity(item.quantity, item.unit)} на {formatMoney(item.revenue)}
                      </span>
                      <span>маржа {formatPercent(item.margin)}</span>
                    </span>
                  </span>
                  <LinkPressed />
                </Link>
              </li>
            ))}
          </Rows>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead className="w-full">Товар</TableHead>
                  <TableHead numeric>Продано</TableHead>
                  <TableHead numeric>Виручка</TableHead>
                  <TableHead numeric from="medium">
                    Собівартість
                  </TableHead>
                  <TableHead numeric from="wide">
                    Націнка
                  </TableHead>
                  <TableHead numeric>Маржинальність</TableHead>
                  <TableHead numeric>Валовий прибуток</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {report.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="min-w-44">
                      <span className="flex items-center gap-3">
                        <ProductThumb id={item.thumb_id} alt="" className="size-9" />
                        <span className="min-w-0">
                          <Link
                            href={`/products/${item.id}`}
                            prefetch={false}
                            className={cn("font-medium underline-offset-4 hover:underline", wrapLong(item.name))}
                          >
                            {item.name}
                          </Link>
                          <span className="block text-xs text-muted-foreground">
                            {item.category_name ?? "Без категорії"}
                          </span>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell numeric>{formatQuantity(item.quantity, item.unit)}</TableCell>
                    <TableCell numeric>{formatMoney(item.revenue)}</TableCell>
                    <TableCell numeric from="medium">
                      {formatMoney(item.cost)}
                    </TableCell>
                    <TableCell numeric from="wide">
                      {formatPercent(item.markup)}
                    </TableCell>
                    <TableCell numeric>{formatPercent(item.margin)}</TableCell>
                    <TableCell numeric className="font-semibold">
                      {formatMoney(item.profit)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            pathname="/reports"
            params={{ ...periodParams(period), sort: query.sort === "profit" ? undefined : query.sort }}
            page={query.page}
            pageSize={PAGE_SIZE}
            total={report.total}
          />
        </>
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
