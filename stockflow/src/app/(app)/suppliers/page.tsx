import { Archive, SearchX, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader, Row, Rows } from "@/components/layout/page";
import { Pagination } from "@/components/list/pagination";
import { SearchField } from "@/components/list/search-field";
import { Phones } from "@/components/phones";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AddSupplierButton } from "@/features/suppliers/supplier-actions";
import { dec } from "@/lib/decimal";
import { PRODUCTS_FORMS, formatCount, formatMoney } from "@/lib/format";
import { phoneEntries } from "@/lib/phone";
import { page } from "@/lib/schemas/common";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { SUPPLIERS_PAGE_SIZE, listSuppliers } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Постачальники" };

const querySchema = z.object({
  q: z.string().trim().max(100).catch(""),
  archived: z.literal("1").optional().catch(undefined),
  page,
});
const PURCHASES_FORMS = ["закупівля", "закупівлі", "закупівель"] as const;

export default async function SuppliersPage({ searchParams }: PageProps<"/suppliers">) {
  const ctx = await requirePage("suppliers.view");
  const query = querySchema.parse(await searchParams);
  const list = await withTenant(ctx.tenantId, (tx) =>
    listSuppliers(tx, ctx, { ...query, archived: Boolean(query.archived) }),
  );
  const manage = can(ctx, "suppliers.manage");
  /** Немає жодного постачальника, а не лише таких, яких шукають: тоді кнопка додавання стоїть посеред сторінки. */
  const empty = list.items.length === 0 && !query.q && !query.archived && query.page === 1;
  const debt = (value: string | null) =>
    value && dec(value).greaterThan(0) ? (
      <span className="font-medium text-warning">борг {formatMoney(value)}</span>
    ) : null;
  const showMoney = can(ctx, "purchases.view");

  return (
    <>
      <PageHeader
        title={query.archived ? "Архів постачальників" : "Постачальники"}
        back={query.archived ? { href: "/suppliers", label: "Постачальники" } : undefined}
        actions={
          <>
            {!query.archived && (
              <Button asChild variant="ghost" size="icon">
                <Link href="/suppliers?archived=1" aria-label="Архів постачальників">
                  <Archive />
                </Link>
              </Button>
            )}
            {manage && !query.archived && !empty && <AddSupplierButton />}
          </>
        }
      >
        <SearchField placeholder="Назва, контакт, телефон" className="lg:max-w-md" />
      </PageHeader>
      {list.items.length > 0 ? (
        <>
          <Rows className="lg:hidden">
            {list.items.map((item) => (
              <Row
                key={item.id}
                href={`/suppliers/${item.id}`}
                title={item.name}
                subtitle={
                  <>
                    {item.contact_name && <span className="block">{item.contact_name}</span>}
                    {item.phone &&
                      phoneEntries(item.phone).map(({ text }) => (
                        <span key={text} className="block">
                          {text}
                        </span>
                      ))}
                    {!item.contact_name && !item.phone && formatCount(item.product_count, PRODUCTS_FORMS)}
                  </>
                }
                value={
                  item.purchased_base && !dec(item.purchased_base).isZero()
                    ? formatMoney(item.purchased_base)
                    : undefined
                }
                detail={debt(item.debt_base)}
                chevron
              />
            ))}
          </Rows>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead>Постачальник</TableHead>
                  <TableHead from="medium">Контакт</TableHead>
                  <TableHead>Телефон</TableHead>
                  <TableHead>Валюта</TableHead>
                  <TableHead numeric from="medium">
                    Товарів
                  </TableHead>
                  {showMoney && <TableHead numeric>Закуплено</TableHead>}
                  {showMoney && <TableHead numeric>Борг</TableHead>}
                </tr>
              </TableHeader>
              <TableBody>
                {list.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <Link href={`/suppliers/${item.id}`} prefetch={false} className="font-medium hover:underline">
                        {item.name}
                      </Link>
                    </TableCell>
                    <TableCell from="medium" className="text-muted-foreground">
                      {item.contact_name}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {item.phone && <Phones value={item.phone} className="py-0.5 whitespace-nowrap hover:underline" />}
                    </TableCell>
                    <TableCell>{item.currency}</TableCell>
                    <TableCell numeric from="medium">
                      {item.product_count}
                    </TableCell>
                    {showMoney && (
                      <TableCell numeric>
                        {formatMoney(item.purchased_base)}
                        <span className="block text-xs text-muted-foreground">
                          {formatCount(item.purchase_count, PURCHASES_FORMS)}
                        </span>
                      </TableCell>
                    )}
                    {showMoney && (
                      <TableCell
                        numeric
                        className={
                          dec(item.debt_base).greaterThan(0) ? "font-medium text-warning" : "text-muted-foreground"
                        }
                      >
                        {dec(item.debt_base).greaterThan(0) ? formatMoney(item.debt_base) : "немає"}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            pathname="/suppliers"
            params={{ q: query.q, archived: query.archived }}
            page={query.page}
            pageSize={SUPPLIERS_PAGE_SIZE}
            total={list.total}
          />
        </>
      ) : query.q ? (
        <EmptyState icon={SearchX} title="Нічого не знайдено" description="Перевірте назву або номер телефону." />
      ) : query.archived ? (
        <EmptyState icon={Archive} title="Архів порожній" />
      ) : (
        <EmptyState
          icon={Users}
          title="Постачальників ще немає"
          description={
            manage
              ? "Додайте першого, щоб оформлювати закупівлі та бачити борги перед ним."
              : "Коли їх додадуть, вони з'являться тут."
          }
        >
          {manage && empty && <AddSupplierButton wide />}
        </EmptyState>
      )}
    </>
  );
}
