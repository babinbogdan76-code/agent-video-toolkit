import { PackagePlus, Plus, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader, Rows } from "@/components/layout/page";
import { type FilterField, Filters } from "@/components/list/filters";
import { Pagination } from "@/components/list/pagination";
import { SearchField } from "@/components/list/search-field";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PurchaseRow } from "@/features/purchases/purchase-row";
import { PurchaseStatusBadge } from "@/features/purchases/purchase-status";
import { dec } from "@/lib/decimal";
import { formatDate, formatMoney, formatQuantity } from "@/lib/format";
import { PURCHASE_STATUS_LABELS } from "@/lib/labels";
import { purchaseListSchema, purchaseStatuses } from "@/lib/schemas/purchases";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { PURCHASES_PAGE_SIZE, listPurchases } from "@/server/repositories/purchases";
import { supplierOptions } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Закупівлі" };

export default async function PurchasesPage({ searchParams }: PageProps<"/purchases">) {
  const ctx = await requirePage("purchases.view");
  const query = purchaseListSchema.parse(await searchParams);
  const { list, suppliers } = await withTenant(ctx.tenantId, async (tx) => ({
    list: await listPurchases(tx, ctx, query),
    suppliers: await supplierOptions(tx, query.supplier),
  }));
  const filtered = Boolean(query.q || query.status || query.supplier);
  const manage = can(ctx, "purchases.manage");
  const fields: FilterField[] = [
    {
      name: "status",
      label: "Стан",
      all: "Усі закупівлі",
      options: [
        { value: "ACTIVE", label: "У дорозі" },
        { value: "UNPAID", label: "Не оплачені повністю" },
        ...purchaseStatuses.map((status) => ({ value: status, label: PURCHASE_STATUS_LABELS[status] })),
      ],
    },
    ...(suppliers.length > 0
      ? [
          {
            name: "supplier",
            label: "Постачальник",
            all: "Усі постачальники",
            options: suppliers.map(({ id, name }) => ({ value: id, label: name })),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Закупівлі"
        actions={
          manage && (
            <Button asChild className="max-lg:size-11 max-lg:px-0">
              <Link href="/purchases/new" aria-label="Нова закупівля">
                <Plus /> <span className="max-lg:hidden">Нова закупівля</span>
              </Link>
            </Button>
          )
        }
      >
        <div className="flex gap-2 lg:flex-wrap lg:items-center">
          <SearchField placeholder="Номер, постачальник" className="lg:max-w-md lg:min-w-72" />
          <Filters fields={fields} />
        </div>
      </PageHeader>
      {list.items.length > 0 ? (
        <>
          <Rows className="lg:hidden">
            {list.items.map((item) => (
              <PurchaseRow key={item.id} purchase={item} />
            ))}
          </Rows>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead>Номер</TableHead>
                  <TableHead>Постачальник</TableHead>
                  <TableHead from="medium">Замовлено</TableHead>
                  <TableHead from="medium">Очікується</TableHead>
                  <TableHead>Стан</TableHead>
                  <TableHead numeric from="wide">
                    Отримано
                  </TableHead>
                  <TableHead numeric>Сума</TableHead>
                  <TableHead numeric>Не оплачено</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {list.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-medium whitespace-nowrap">
                      <Link
                        href={`/purchases/${item.id}`}
                        prefetch={false}
                        className="rounded underline-offset-4 hover:underline"
                      >
                        {item.number}
                      </Link>
                      <span className="block text-xs font-normal text-muted-foreground @min-[54rem]:hidden">
                        {formatDate(item.order_date, "UTC", { short: true })}
                      </span>
                    </TableCell>
                    <TableCell>{item.supplier_name}</TableCell>
                    <TableCell from="medium" className="whitespace-nowrap text-muted-foreground">
                      {formatDate(item.order_date, "UTC", { short: true })}
                    </TableCell>
                    <TableCell from="medium" className="whitespace-nowrap text-muted-foreground">
                      {item.expected_date ? formatDate(item.expected_date, "UTC", { short: true }) : "–"}
                    </TableCell>
                    <TableCell>
                      <PurchaseStatusBadge status={item.status} />
                    </TableCell>
                    <TableCell numeric from="wide" className="text-muted-foreground">
                      {formatQuantity(item.received)} з {formatQuantity(item.ordered)}
                    </TableCell>
                    <TableCell numeric>{formatMoney(item.total, item.currency)}</TableCell>
                    <TableCell numeric>
                      {dec(item.outstanding).greaterThan(0) ? (
                        <span className="font-medium text-warning">{formatMoney(item.outstanding, item.currency)}</span>
                      ) : (
                        "–"
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            pathname="/purchases"
            params={{ q: query.q, status: query.status, supplier: query.supplier }}
            page={query.page}
            pageSize={PURCHASES_PAGE_SIZE}
            total={list.total}
          />
        </>
      ) : filtered || query.page > 1 ? (
        <EmptyState
          icon={SearchX}
          title="Закупівель не знайдено"
          description="Змініть пошук або приберіть частину фільтрів."
        >
          <Button asChild variant="secondary">
            <Link href="/purchases">Показати всі закупівлі</Link>
          </Button>
        </EmptyState>
      ) : (
        <EmptyState
          icon={PackagePlus}
          title="Закупівель ще немає"
          description={
            manage
              ? "Оформіть замовлення постачальнику: доставка й комісії розподіляться між товарами, а залишки зміняться, коли товар приїде."
              : "Коли їх оформлять, вони з'являться тут."
          }
        >
          {manage && (
            <Button asChild>
              <Link href="/purchases/new">Нова закупівля</Link>
            </Button>
          )}
        </EmptyState>
      )}
    </>
  );
}
