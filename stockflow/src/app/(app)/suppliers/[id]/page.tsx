import { Mail, MapPin, Phone, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/feedback/empty-state";
import { Notice } from "@/components/feedback/notice";
import { Columns, Fact, Facts, PageHeader, Rows, Section, Stack } from "@/components/layout/page";
import { Phones } from "@/components/phones";
import { Button } from "@/components/ui/button";
import { PurchaseRow } from "@/features/purchases/purchase-row";
import { SupplierActions } from "@/features/suppliers/supplier-actions";
import { dec, sum } from "@/lib/decimal";
import { PRODUCTS_FORMS, formatCount, formatMoney } from "@/lib/format";
import { currencyTitle } from "@/lib/labels";
import { purchaseListSchema } from "@/lib/schemas/purchases";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { orNotFound } from "@/server/page";
import { listPurchases } from "@/server/repositories/purchases";
import { getSupplier } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Постачальник" };

export default async function SupplierPage({ params }: PageProps<"/suppliers/[id]">) {
  const ctx = await requirePage("suppliers.view");
  const { id } = await params;
  const { supplier, purchases } = await orNotFound(id, () =>
    withTenant(ctx.tenantId, async (tx) => ({
      supplier: await getSupplier(tx, ctx, id),
      purchases: can(ctx, "purchases.view")
        ? await listPurchases(tx, ctx, purchaseListSchema.parse({ supplier: id }))
        : null,
    })),
  );
  const archived = Boolean(supplier.archivedAt);
  const totals = supplier.totals ?? [];
  const debtBase = sum(totals.map((row) => row.debt_base));

  return (
    <>
      <PageHeader
        title={supplier.name}
        back={{ href: archived ? "/suppliers?archived=1" : "/suppliers", label: "Постачальники" }}
        actions={
          <>
            {can(ctx, "purchases.manage") && !archived && (
              <Button asChild className="max-lg:size-11 max-lg:px-0">
                <Link href={`/purchases/new?supplier=${supplier.id}`} aria-label="Нова закупівля">
                  <Plus /> <span className="max-lg:hidden">Нова закупівля</span>
                </Link>
              </Button>
            )}
            {can(ctx, "suppliers.manage") && <SupplierActions supplier={supplier} archived={archived} />}
          </>
        }
      />
      <Columns>
        <Stack>
          {archived && <Notice title="Постачальник в архіві">Його не можна вибрати в новій закупівлі.</Notice>}
          {purchases && (
            <Section
              title="Закупівлі"
              flush
              actions={
                purchases.total > purchases.items.length && (
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/purchases?supplier=${supplier.id}`}>Усі {purchases.total}</Link>
                  </Button>
                )
              }
            >
              {purchases.items.length > 0 ? (
                <Rows className="rounded-none border-0">
                  {purchases.items.map((item) => (
                    <PurchaseRow key={item.id} purchase={item} showSupplier={false} />
                  ))}
                </Rows>
              ) : (
                <EmptyState title="Закупівель ще не було" className="py-8" />
              )}
            </Section>
          )}
        </Stack>
        <Stack>
          {totals.length > 0 && (
            <Section title="Розрахунки">
              <Facts>
                <Fact label="Борг" strong hint="Отримано, але ще не оплачено">
                  {debtBase.greaterThan(0) ? <span className="text-warning">{formatMoney(debtBase)}</span> : "Немає"}
                </Fact>
              </Facts>
              {totals.map((row) => (
                <Facts key={row.currency} className="mt-3 border-t pt-3">
                  <Fact label={`Закуплено, ${row.currency}`}>{formatMoney(row.total, row.currency)}</Fact>
                  <Fact label="Оплачено">{formatMoney(row.paid, row.currency)}</Fact>
                  {row.currency !== "UAH" && dec(row.debt).greaterThan(0) && (
                    <Fact label="Борг у валюті">{formatMoney(row.debt, row.currency)}</Fact>
                  )}
                  {dec(row.outstanding).greaterThan(row.debt) && (
                    <Fact label="Ще оплатити" hint="Разом із товаром у дорозі">
                      {formatMoney(row.outstanding, row.currency)}
                    </Fact>
                  )}
                </Facts>
              ))}
            </Section>
          )}
          <Section title="Контакти">
            <div className="grid gap-1">
              {supplier.contactName && <p className="pb-1 font-medium">{supplier.contactName}</p>}
              {supplier.phone && (
                <div className="flex gap-3">
                  <Phone aria-hidden className="mt-[0.8125rem] size-[1.125rem] shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <Phones value={supplier.phone} className="rounded-lg py-3" />
                  </div>
                </div>
              )}
              {supplier.email && (
                <a
                  href={`mailto:${supplier.email}`}
                  className="flex min-h-11 items-center gap-3 rounded-lg wrap-anywhere"
                >
                  <Mail aria-hidden className="size-[1.125rem] shrink-0 text-muted-foreground" /> {supplier.email}
                </a>
              )}
              {supplier.address && (
                <p className="flex min-h-11 items-center gap-3">
                  <MapPin aria-hidden className="size-[1.125rem] shrink-0 text-muted-foreground" /> {supplier.address}
                </p>
              )}
              {!supplier.contactName && !supplier.phone && !supplier.email && !supplier.address && (
                <p className="text-sm text-muted-foreground">Контактів ще не додано.</p>
              )}
            </div>
            <Facts className="mt-3 border-t pt-3">
              <Fact label="Валюта розрахунків">{currencyTitle(supplier.currency)}</Fact>
              <Fact label="Товари">
                {supplier._count.products > 0 ? (
                  <Link
                    href={`/products?supplier=${supplier.id}`}
                    className="underline decoration-border underline-offset-4 hover:decoration-foreground"
                  >
                    {formatCount(supplier._count.products, PRODUCTS_FORMS)}
                  </Link>
                ) : (
                  "Немає"
                )}
              </Fact>
            </Facts>
            {supplier.notes && (
              <p className="mt-3 border-t pt-3 text-sm break-words whitespace-pre-line text-muted-foreground">
                {supplier.notes}
              </p>
            )}
          </Section>
        </Stack>
      </Columns>
    </>
  );
}
