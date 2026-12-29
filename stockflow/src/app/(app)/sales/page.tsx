import { ReceiptText, SearchX, ShoppingBag } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader, Row, Rows } from "@/components/layout/page";
import { type FilterField, Filters } from "@/components/list/filters";
import { Pagination } from "@/components/list/pagination";
import { SearchField } from "@/components/list/search-field";
import { Button } from "@/components/ui/button";
import { CellText, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SaleStatusBadge, methodsLabel } from "@/features/sales/sale-status";
import { dec } from "@/lib/decimal";
import { SALES_FORMS, formatCount, formatDay, formatMoney, formatRelative, formatTime } from "@/lib/format";
import { SALE_STATUS_LABELS } from "@/lib/labels";
import { resolvePeriod } from "@/lib/period";
import { saleListSchema } from "@/lib/schemas/sales";
import { cn, wrapLong } from "@/lib/utils";
import { can, requireAnyPermission } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { SALES_PAGE_SIZE, type SaleListItem, listCashiers, listSales } from "@/server/services/sales";

export const metadata: Metadata = { title: "Чеки" };

const itemsLabel = (sale: SaleListItem): string =>
  sale.items > 1 ? `${sale.first_item} та ще ${sale.items - 1}` : (sale.first_item ?? "Без товарів");

export default async function SalesPage({ searchParams }: PageProps<"/sales">) {
  const ctx = await requireAnyPermission("sales.create", "sales.viewAll");
  const query = saleListSchema.parse(await searchParams);
  const { timezone } = ctx.settings;
  const period = query.period ? resolvePeriod(query, timezone) : null;
  const viewAll = can(ctx, "sales.viewAll");
  const { list, cashiers } = await withTenant(ctx.tenantId, async (tx) => ({
    list: await listSales(tx, ctx, { ...query, start: period?.start, end: period?.end }),
    cashiers: viewAll ? await listCashiers(tx, ctx) : [],
  }));
  const filtered = Boolean(query.q || query.status || query.method || query.user || period);
  const showCosts = can(ctx, "costs.view");
  const showCashier = cashiers.length > 1;
  const returned = dec(list.returned);

  const fields: FilterField[] = [
    {
      name: "status",
      label: "Стан",
      all: "Усі чеки",
      options: Object.entries(SALE_STATUS_LABELS).map(([value, label]) => ({ value, label })),
    },
    {
      name: "method",
      label: "Оплата",
      all: "Будь-яка оплата",
      options: [
        { value: "CASH", label: "Готівка" },
        { value: "CASHLESS", label: "Безготівка" },
        { value: "MIXED", label: "Змішана" },
      ],
    },
    ...(showCashier
      ? [
          {
            name: "user",
            label: "Продавець",
            all: "Усі продавці",
            options: cashiers.map(({ id, name }) => ({ value: id, label: name })),
          },
        ]
      : []),
  ];

  const days = [...Map.groupBy(list.items, (sale) => formatDay(sale.sold_at, timezone))];

  return (
    <>
      <PageHeader
        title="Чеки"
        actions={
          can(ctx, "sales.create") && (
            <Button asChild variant="sale" className="max-lg:hidden">
              <Link href="/sale">
                <ShoppingBag /> Новий продаж
              </Link>
            </Button>
          )
        }
      >
        <div className="flex gap-2 lg:flex-wrap lg:items-center">
          <SearchField placeholder="Номер чека або товар" className="lg:max-w-md lg:min-w-72" />
          <Filters fields={fields} period={period} />
        </div>
      </PageHeader>

      {list.items.length > 0 ? (
        <>
          <p className="mb-2 px-1 text-xs text-muted-foreground tabular-nums">
            {formatCount(list.count, SALES_FORMS)} на {formatMoney(list.total)}
            {returned.greaterThan(0) && `, з них повернено ${formatMoney(returned)}`}
          </p>
          <div className="grid gap-4 lg:hidden">
            {days.map(([day, sales]) => (
              <section key={day}>
                <h2 className="mb-1.5 px-1 text-sm font-semibold">{day}</h2>
                <Rows>
                  {sales.map((sale) => (
                    <Row
                      key={sale.id}
                      href={`/sales/${sale.id}`}
                      title={itemsLabel(sale)}
                      subtitle={
                        <>
                          <span className="block tabular-nums">
                            {[formatTime(sale.sold_at, timezone), sale.number, showCashier && sale.user_name]
                              .filter(Boolean)
                              .join(", ")}
                          </span>
                          {sale.status !== "COMPLETED" && (
                            <span className="mt-1.5 block">
                              <SaleStatusBadge status={sale.status} />
                            </span>
                          )}
                        </>
                      }
                      value={formatMoney(sale.total)}
                      detail={methodsLabel(sale.methods)}
                    />
                  ))}
                </Rows>
              </section>
            ))}
          </div>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead>Номер</TableHead>
                  <TableHead from="medium">Час</TableHead>
                  <TableHead className="w-full">Товари</TableHead>
                  {showCashier && <TableHead from="wide">Продавець</TableHead>}
                  <TableHead from="medium">Оплата</TableHead>
                  <TableHead from="wide">Стан</TableHead>
                  {showCosts && <TableHead numeric>Валовий прибуток</TableHead>}
                  <TableHead numeric>Сума</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {list.items.map((sale) => (
                  <TableRow key={sale.id}>
                    <TableCell className="font-medium whitespace-nowrap">
                      <Link
                        href={`/sales/${sale.id}`}
                        prefetch={false}
                        className="rounded underline-offset-4 hover:underline"
                      >
                        {sale.number}
                      </Link>
                      <span className="block text-xs font-normal text-muted-foreground tabular-nums @min-[54rem]:hidden">
                        {formatRelative(sale.sold_at, timezone)}
                      </span>
                    </TableCell>
                    <TableCell from="medium" className="whitespace-nowrap text-muted-foreground tabular-nums">
                      {formatRelative(sale.sold_at, timezone)}
                    </TableCell>
                    <TableCell className={cn("min-w-36", wrapLong(itemsLabel(sale)))}>{itemsLabel(sale)}</TableCell>
                    {showCashier && (
                      <TableCell from="wide" className="text-muted-foreground">
                        <CellText>{sale.user_name}</CellText>
                      </TableCell>
                    )}
                    <TableCell from="medium" className="text-muted-foreground">
                      {methodsLabel(sale.methods)}
                    </TableCell>
                    <TableCell from="wide" className="whitespace-nowrap text-muted-foreground">
                      {sale.status === "COMPLETED" ? (
                        SALE_STATUS_LABELS.COMPLETED
                      ) : (
                        <SaleStatusBadge status={sale.status} />
                      )}
                    </TableCell>
                    {showCosts && <TableCell numeric>{formatMoney(sale.profit)}</TableCell>}
                    <TableCell numeric className="font-semibold">
                      {formatMoney(sale.total)}
                      {dec(sale.returned_total).greaterThan(0) && (
                        <span className="block text-xs font-normal text-warning">
                          повернено {formatMoney(sale.returned_total)}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            pathname="/sales"
            params={{
              q: query.q,
              period: query.period,
              from: query.from,
              to: query.to,
              status: query.status,
              method: query.method,
              user: query.user,
            }}
            page={query.page}
            pageSize={SALES_PAGE_SIZE}
            total={list.count}
          />
        </>
      ) : filtered || query.page > 1 ? (
        <EmptyState
          icon={SearchX}
          title="Чеків не знайдено"
          description="Змініть період, пошук або приберіть частину фільтрів."
        >
          <Button asChild variant="secondary">
            <Link href="/sales">Показати всі чеки</Link>
          </Button>
        </EmptyState>
      ) : (
        <EmptyState
          icon={ReceiptText}
          title="Продажів ще не було"
          description="Тут зберігатимуться всі чеки: їх можна відкрити й оформити за ними повернення."
        >
          {can(ctx, "sales.create") && (
            <Button asChild variant="sale">
              <Link href="/sale">Провести перший продаж</Link>
            </Button>
          )}
        </EmptyState>
      )}
    </>
  );
}
