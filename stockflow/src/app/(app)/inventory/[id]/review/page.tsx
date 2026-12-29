import { PartyPopper } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { EmptyState } from "@/components/feedback/empty-state";
import { Notice } from "@/components/feedback/notice";
import { Columns, PageHeader, Section, Stack } from "@/components/layout/page";
import { Pagination } from "@/components/list/pagination";
import { Button } from "@/components/ui/button";
import { ApplyInventory } from "@/features/inventory/apply-inventory";
import { CountList } from "@/features/inventory/count-list";
import { CountSummary } from "@/features/inventory/count-summary";
import { POSITIONS_OBJECT_FORMS, formatCount } from "@/lib/format";
import { inventoryItemsSchema } from "@/lib/schemas/stock";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { orNotFound } from "@/server/page";
import { INVENTORY_PAGE_SIZE, getInventory, listInventoryItems } from "@/server/services/inventory";

export const metadata: Metadata = { title: "Підсумок інвентаризації" };

/** Останній крок перед зміною залишків: що саме зміниться і скільки це коштує. */
export default async function InventoryReviewPage({ params, searchParams }: PageProps<"/inventory/[id]/review">) {
  const ctx = await requirePage("inventory.count");
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const query = inventoryItemsSchema.parse({ page: search.page, filter: "different" });
  const { count, list } = await orNotFound(id, () =>
    withTenant(ctx.tenantId, async (tx) => ({
      count: await getInventory(tx, ctx, id),
      list: await listInventoryItems(tx, ctx, id, query),
    })),
  );
  if (count.status !== "IN_PROGRESS") redirect(`/inventory/${id}`);
  const { summary } = count;
  const pending = summary.items - summary.counted;
  const canApply = can(ctx, "inventory.approve");

  return (
    <>
      <PageHeader title="Підсумок" back={{ href: `/inventory/${id}`, label: count.number }} />
      <Columns>
        <Stack className="max-xl:order-2">
          <Section
            title="Розбіжності"
            description={list.total > 0 ? "Саме ці залишки зміняться після застосування" : undefined}
            flush={list.total > 0}
            className={list.total > 0 ? "[&>div:last-child]:border-0 [&>div:last-child]:bg-transparent" : undefined}
          >
            {list.total > 0 ? (
              <>
                <CountList countId={id} warehouseId={count.warehouse.id} items={list.items} editable={false} />
                <Pagination
                  pathname={`/inventory/${id}/review`}
                  params={{}}
                  page={query.page}
                  pageSize={INVENTORY_PAGE_SIZE}
                  total={list.total}
                />
              </>
            ) : (
              <EmptyState
                icon={PartyPopper}
                title={summary.counted > 0 ? "Усе пораховане збіглося з обліком" : "Ще нічого не пораховано"}
                description={
                  summary.counted > 0
                    ? "Залишки не зміняться, а інвентаризація збережеться в історії."
                    : "Поверніться до підрахунку та запишіть фактичну кількість."
                }
                className="py-8"
              />
            )}
          </Section>
        </Stack>
        <Stack>
          <Section title="Що пораховано">
            <CountSummary count={count} />
          </Section>
          {pending > 0 && summary.counted > 0 && (
            <Notice
              kind="warning"
              title={`Не пораховано ${formatCount(pending, POSITIONS_OBJECT_FORMS)}`}
              actions={
                <Button asChild variant="outline" size="sm">
                  <Link href={`/inventory/${id}?filter=pending`}>Показати їх</Link>
                </Button>
              }
            >
              Їхні залишки лишаться без змін.
            </Notice>
          )}
          {!canApply && (
            <Notice>
              Застосувати результати може керівник із дозволом на завершення інвентаризації. Пораховане вже збережено.
            </Notice>
          )}
        </Stack>
      </Columns>
      <ApplyInventory countId={id} canApply={canApply} empty={summary.counted === 0} />
    </>
  );
}
