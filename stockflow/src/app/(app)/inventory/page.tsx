import { ClipboardList } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { z } from "zod";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader, Row, Rows, Section, Stack } from "@/components/layout/page";
import { Pagination } from "@/components/list/pagination";
import { CellText, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CountProgress, InventoryStatusBadge } from "@/features/inventory/inventory-status";
import { StartInventoryButton } from "@/features/inventory/start-inventory";
import { dec } from "@/lib/decimal";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { page } from "@/lib/schemas/common";
import { can, requirePage, seesWholeStock } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { listWarehouses } from "@/server/repositories/stock";
import { categoryOptions } from "@/server/services/categories";
import { type InventoryListItem, listInventories } from "@/server/services/inventory";

export const metadata: Metadata = { title: "Інвентаризація" };

const querySchema = z.object({ page });
const scopeOf = (item: InventoryListItem): string => `${item.warehouse_name}, ${item.category_name ?? "усі товари"}`;

export default async function InventoriesPage({ searchParams }: PageProps<"/inventory">) {
  const ctx = await requirePage("stock.view");
  if (!seesWholeStock(ctx)) forbidden();
  const query = querySchema.parse(await searchParams);
  const canCount = can(ctx, "inventory.count");
  const { list, warehouses, categories } = await withTenant(ctx.tenantId, async (tx) => ({
    list: await listInventories(tx, ctx, query.page),
    warehouses: canCount ? await listWarehouses(tx) : [],
    categories: canCount ? await categoryOptions(tx, ctx) : [],
  }));
  const { timezone } = ctx.settings;
  const active = list.items.filter((item) => item.status === "IN_PROGRESS");
  const past = list.items.filter((item) => item.status !== "IN_PROGRESS");
  const result = (item: InventoryListItem) => {
    if (item.status !== "COMPLETED" || item.surplus_value === null || item.shortage_value === null) return null;
    const value = dec(item.surplus_value).minus(dec(item.shortage_value));
    return value.isZero() ? (
      "без втрат"
    ) : (
      <span className={value.isNegative() ? "text-destructive" : undefined}>
        {formatMoney(value, "UAH", { sign: true })}
      </span>
    );
  };

  return (
    <>
      <PageHeader
        title="Інвентаризація"
        actions={canCount && list.total > 0 && <StartInventoryButton warehouses={warehouses} categories={categories} />}
      />
      {list.total > 0 ? (
        <Stack>
          {active.length > 0 && (
            <Section title="Триває зараз" flush>
              <ul className="divide-y">
                {active.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={`/inventory/${item.id}`}
                      className="block px-4 py-3.5 transition-colors hover:bg-accent/60 active:bg-accent"
                    >
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="font-semibold">{item.number}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {formatDate(item.started_at, timezone)}
                        </span>
                      </span>
                      <span className="mt-0.5 mb-2.5 block text-sm text-muted-foreground">{scopeOf(item)}</span>
                      <CountProgress counted={item.counted} items={item.items} />
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {past.length > 0 && (
            <section aria-label="Попередні інвентаризації">
              {active.length > 0 && <h2 className="mb-2 px-1 text-base font-semibold">Попередні</h2>}
              <Rows className="lg:hidden">
                {past.map((item) => (
                  <Row
                    key={item.id}
                    href={`/inventory/${item.id}`}
                    title={item.number}
                    subtitle={
                      <>
                        <span className="block">{scopeOf(item)}</span>
                        <span className="block tabular-nums">{formatDate(item.started_at, timezone)}</span>
                        {item.status === "CANCELLED" && (
                          <span className="mt-1.5 flex">
                            <InventoryStatusBadge status={item.status} />
                          </span>
                        )}
                      </>
                    }
                    value={result(item)}
                    detail={`${item.counted} із ${item.items}`}
                    className="items-start"
                  />
                ))}
              </Rows>
              <div className="hidden lg:block">
                <Table>
                  <TableHeader>
                    <tr>
                      <TableHead>Номер</TableHead>
                      <TableHead>Дата</TableHead>
                      <TableHead className="w-full">Що рахували</TableHead>
                      <TableHead>Стан</TableHead>
                      <TableHead from="medium">Розпочато</TableHead>
                      <TableHead numeric from="medium">
                        Пораховано
                      </TableHead>
                      <TableHead numeric>Фінансова різниця</TableHead>
                    </tr>
                  </TableHeader>
                  <TableBody>
                    {past.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="font-medium whitespace-nowrap">
                          <Link
                            href={`/inventory/${item.id}`}
                            prefetch={false}
                            className="rounded underline-offset-4 hover:underline"
                          >
                            {item.number}
                          </Link>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                          {formatDate(item.started_at, timezone, { short: true })}
                        </TableCell>
                        <TableCell>{scopeOf(item)}</TableCell>
                        <TableCell>
                          <InventoryStatusBadge status={item.status} />
                        </TableCell>
                        <TableCell from="medium" className="text-muted-foreground">
                          <CellText>{item.user_name}</CellText>
                        </TableCell>
                        <TableCell numeric from="medium">
                          {formatNumber(item.counted)} із {formatNumber(item.items)}
                        </TableCell>
                        <TableCell numeric className="font-semibold">
                          {result(item) ?? "–"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>
          )}
          <Pagination pathname="/inventory" params={{}} page={query.page} pageSize={list.pageSize} total={list.total} />
        </Stack>
      ) : (
        <EmptyState
          icon={ClipboardList}
          title="Інвентаризацій ще не було"
          description={
            canCount
              ? "Порахуйте товар на полицях, і система покаже нестачі, надлишки та їхню вартість. Залишки зміняться лише після вашого підтвердження."
              : "Коли товар порахують, результат з'явиться тут."
          }
        >
          {canCount && <StartInventoryButton wide warehouses={warehouses} categories={categories} />}
        </EmptyState>
      )}
    </>
  );
}
