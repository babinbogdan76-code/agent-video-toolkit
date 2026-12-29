import { ChevronRight, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/feedback/empty-state";
import { Columns, Fact, Facts, PageHeader, Section, Stack } from "@/components/layout/page";
import { Pagination, withParams } from "@/components/list/pagination";
import { LinkPills } from "@/components/list/pills";
import { SearchField } from "@/components/list/search-field";
import { Button } from "@/components/ui/button";
import { CancelInventory } from "@/features/inventory/cancel-inventory";
import { CountList } from "@/features/inventory/count-list";
import { CountSummary } from "@/features/inventory/count-summary";
import { CountProgress, InventoryStatusBadge } from "@/features/inventory/inventory-status";
import { LostCounts } from "@/features/inventory/unsaved-counts";
import { formatDateTime } from "@/lib/format";
import { inventoryItemsSchema } from "@/lib/schemas/stock";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { orNotFound } from "@/server/page";
import { INVENTORY_PAGE_SIZE, getInventory, listInventoryItems } from "@/server/services/inventory";

export const metadata: Metadata = { title: "Інвентаризація" };

const EMPTY = {
  all: "Товарів не знайдено",
  pending: "Усе пораховано",
  counted: "Ще нічого не пораховано",
  different: "Розбіжностей немає",
} as const;

export default async function InventoryPage({ params, searchParams }: PageProps<"/inventory/[id]">) {
  const ctx = await requirePage("stock.view");
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const { count, list, query } = await orNotFound(id, () =>
    withTenant(ctx.tenantId, async (tx) => {
      const details = await getInventory(tx, ctx, id);
      // У завершеній інвентаризації насамперед цікавлять розбіжності.
      const parsed = inventoryItemsSchema.parse({
        ...search,
        filter:
          search.filter ??
          (details.status === "COMPLETED" && details.summary.different > 0 && !search.q ? "different" : "all"),
      });
      return { count: details, query: parsed, list: await listInventoryItems(tx, ctx, id, parsed) };
    }),
  );
  const { summary } = count;
  const { timezone } = ctx.settings;
  const active = count.status === "IN_PROGRESS";
  const editable = active && can(ctx, "inventory.count");
  const pathname = `/inventory/${id}`;
  const filters = [
    { key: "all", label: "Усі", count: summary.items },
    ...(active ? [{ key: "pending", label: "Не пораховано", count: summary.items - summary.counted }] : []),
    { key: "counted", label: "Пораховано", count: summary.counted },
    { key: "different", label: "Розбіжності", count: summary.different },
  ].map((item) => ({
    ...item,
    href: withParams(pathname, { q: query.q, filter: item.key === "all" && active ? undefined : item.key }),
    active: item.key === query.filter,
  }));

  const items = (
    <div className="grid min-w-0 content-start gap-3 *:min-w-0">
      <SearchField placeholder="Назва, артикул або штрихкод" className="lg:max-w-md" />
      <LinkPills label="Які товари показати" items={filters} />
      {list.items.length === 0 && (
        <EmptyState
          icon={SearchX}
          title={query.q ? "Нічого не знайдено" : EMPTY[query.filter]}
          description={query.q ? "Перевірте назву, артикул або штрихкод." : undefined}
          className="py-10"
        >
          {(query.q || query.filter !== "all") && (
            <Button asChild variant="secondary">
              <Link href={withParams(pathname, { filter: active ? undefined : "all" })}>Показати всі</Link>
            </Button>
          )}
        </EmptyState>
      )}
      <CountList countId={id} warehouseId={count.warehouse.id} items={list.items} editable={editable} />
      <Pagination
        pathname={pathname}
        params={{ q: query.q, filter: query.filter }}
        page={query.page}
        pageSize={INVENTORY_PAGE_SIZE}
        total={list.total}
      />
    </div>
  );

  return (
    <>
      <PageHeader
        title={count.number}
        back={{ href: "/inventory", label: "Інвентаризація" }}
        actions={active ? editable && <CancelInventory countId={id} /> : <InventoryStatusBadge status={count.status} />}
      >
        {active && (
          <div className="grid grid-cols-1 gap-2">
            <p className="text-sm text-muted-foreground">
              {count.warehouse.name}, {count.category?.name ?? "усі товари"}
              {count.comment && <span className="block">{count.comment}</span>}
            </p>
            <CountProgress counted={summary.counted} items={summary.items} />
          </div>
        )}
      </PageHeader>
      {!editable && <LostCounts status={count.status} />}
      {active ? (
        items
      ) : (
        <Columns>
          <Stack className="max-xl:order-2">{items}</Stack>
          <Stack>
            <Section title="Підсумок">
              <CountSummary count={count} />
            </Section>
            <Section title="Дані">
              <Facts>
                <Fact label="Склад">{count.warehouse.name}</Fact>
                <Fact label="Товари">{count.category?.name ?? "Усі"}</Fact>
                <Fact label="Розпочато">
                  {formatDateTime(count.startedAt, timezone)}
                  {count.startedBy && (
                    <span className="block text-xs text-muted-foreground">{count.startedBy.name}</span>
                  )}
                </Fact>
                {count.completedAt && (
                  <Fact label="Завершено">
                    {formatDateTime(count.completedAt, timezone)}
                    {count.completedBy && (
                      <span className="block text-xs text-muted-foreground">{count.completedBy.name}</span>
                    )}
                  </Fact>
                )}
                {count.cancelledAt && <Fact label="Скасовано">{formatDateTime(count.cancelledAt, timezone)}</Fact>}
                {count.comment && <Fact label="Коментар">{count.comment}</Fact>}
              </Facts>
              {count.status === "COMPLETED" && summary.different > 0 && (
                <Button asChild variant="ghost" size="sm" className="mt-3 -ml-3">
                  <Link href={`/stock/movements?reference=${id}`}>
                    Рухи за інвентаризацією <ChevronRight />
                  </Link>
                </Button>
              )}
            </Section>
          </Stack>
        </Columns>
      )}
    </>
  );
}
