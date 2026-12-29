import { History, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader } from "@/components/layout/page";
import { type FilterField, Filters } from "@/components/list/filters";
import { withParams } from "@/components/list/pagination";
import { SearchField } from "@/components/list/search-field";
import { Button } from "@/components/ui/button";
import { Movements } from "@/features/stock/movements";
import { MOVEMENT_LABELS } from "@/lib/labels";
import { movementListSchema, movementTypes } from "@/lib/schemas/stock";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { inScope } from "@/server/repositories/catalog";
import { listMovements, listWarehouses } from "@/server/repositories/stock";

export const metadata: Metadata = { title: "Журнал рухів" };

export default async function MovementsPage({ searchParams }: PageProps<"/stock/movements">) {
  const ctx = await requirePage("stock.view");
  const query = movementListSchema.parse(await searchParams);
  const { list, warehouses, product } = await withTenant(ctx.tenantId, async (tx) => ({
    list: await listMovements(tx, ctx, query),
    warehouses: await listWarehouses(tx, true),
    product: query.product
      ? await tx.product.findFirst({ where: { id: query.product, ...inScope(ctx) }, select: { id: true, name: true } })
      : null,
  }));
  const params = {
    q: query.q,
    type: query.type,
    warehouse: query.warehouse,
    product: query.product,
    variant: query.variant,
    reference: query.reference,
  };
  const filtered = Object.values(params).some(Boolean);
  const fields: FilterField[] = [
    {
      name: "type",
      label: "Операція",
      all: "Усі операції",
      options: movementTypes.map((type) => ({ value: type, label: MOVEMENT_LABELS[type] })),
    },
    ...(warehouses.length > 1
      ? [
          {
            name: "warehouse",
            label: "Склад",
            all: "Усі склади",
            options: warehouses.map(({ id, name }) => ({ value: id, label: name })),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title={product ? `Рух: ${product.name}` : query.reference ? "Рухи за документом" : "Журнал рухів"}
        back={product ? { href: `/products/${product.id}`, label: product.name } : { href: "/stock", label: "Склад" }}
      >
        <div className="flex gap-2 lg:flex-wrap lg:items-center">
          {!product && <SearchField placeholder="Назва, артикул, код" className="lg:max-w-md lg:min-w-72" />}
          <Filters fields={fields} />
        </div>
      </PageHeader>
      <p className="mb-3 px-1 text-xs text-muted-foreground">
        Записи журналу не можна змінити чи видалити. Помилку виправляє нова операція.
      </p>
      {list.items.length > 0 ? (
        <>
          <Movements
            items={list.items}
            timezone={ctx.settings.timezone}
            showProduct={!product}
            showCosts={can(ctx, "costs.view")}
            showWarehouse={warehouses.length > 1}
          />
          <nav aria-label="Сторінки" className="mt-4 flex justify-between gap-3">
            {query.before ? (
              <Button asChild variant="secondary">
                <Link href={withParams("/stock/movements", params)}>До найновіших</Link>
              </Button>
            ) : (
              <span />
            )}
            {list.next && (
              <Button asChild variant="secondary">
                <Link href={withParams("/stock/movements", { ...params, before: list.next })}>Показати раніші</Link>
              </Button>
            )}
          </nav>
        </>
      ) : filtered ? (
        <EmptyState
          icon={SearchX}
          title="Записів не знайдено"
          description="Змініть пошук або приберіть частину фільтрів."
        />
      ) : (
        <EmptyState
          icon={History}
          title="Рухів ще не було"
          description="Тут з'являтиметься кожне надходження, продаж, повернення та списання."
        />
      )}
    </>
  );
}
