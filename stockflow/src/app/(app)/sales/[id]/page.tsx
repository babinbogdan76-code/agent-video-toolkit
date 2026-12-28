import { ArrowLeftRight, Undo2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Columns, Fact, Facts, PageHeader, Rows, Section, Stack } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { SaleStatusBadge } from "@/features/sales/sale-status";
import { dec, sum } from "@/lib/decimal";
import { formatDateTime, formatMoney, formatQuantity } from "@/lib/format";
import { PAYMENT_METHOD_LABELS, RETURN_CONDITION_LABELS, RETURN_REASON_LABELS } from "@/lib/labels";
import { can, requireAnyPermission } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { orNotFound } from "@/server/page";
import { getSale } from "@/server/services/sales";

export const metadata: Metadata = { title: "Чек" };

export default async function SaleDetailsPage({ params }: PageProps<"/sales/[id]">) {
  const ctx = await requireAnyPermission("sales.create", "sales.viewAll");
  const { id } = await params;
  const sale = await orNotFound(id, () => withTenant(ctx.tenantId, (tx) => getSale(tx, ctx, id)));
  const { timezone } = ctx.settings;
  const discount = dec(sale.itemDiscount).plus(sale.cartDiscount);
  const payments = sale.payments.filter((payment) => payment.kind === "SALE");
  const cash = sum(payments.filter((payment) => payment.method === "CASH").map((payment) => payment.amount));
  const canReturn = can(ctx, "returns.create") && sale.status !== "RETURNED";
  const productLinks = can(ctx, "products.view");

  return (
    <>
      <PageHeader
        title={
          <>
            <span className="max-sm:hidden">Чек </span>
            {sale.number}
          </>
        }
        back={{ href: "/sales", label: "Чеки" }}
        actions={
          canReturn && (
            <Button asChild variant="secondary">
              <Link href={`/sales/${id}/return`}>
                <Undo2 /> Повернення
              </Link>
            </Button>
          )
        }
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 pb-1">
          <SaleStatusBadge status={sale.status} />
          <span className="text-sm text-muted-foreground tabular-nums">{formatDateTime(sale.soldAt, timezone)}</span>
        </div>
      </PageHeader>

      <Columns>
        <Stack>
          <Section title="Товари" flush>
            <Rows className="rounded-none border-0">
              {sale.items.map((item) => {
                const reduced = dec(item.itemDiscount).plus(item.cartDiscount);
                return (
                  <li key={item.id} className="flex items-start gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium break-words">{item.productName}</p>
                      <p className="text-xs text-muted-foreground">
                        {[item.variantName, item.sku].filter(Boolean).join(", ")}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                        {formatQuantity(item.quantity, item.unit)} по {formatMoney(item.unitPrice)}
                        {reduced.greaterThan(0) && `, знижка ${formatMoney(reduced)}`}
                      </p>
                      {item.costTotal !== null && (
                        <p className="text-xs text-muted-foreground tabular-nums">
                          Собівартість {formatMoney(item.costTotal)}
                        </p>
                      )}
                      {dec(item.returnedQuantity).greaterThan(0) && (
                        <p className="mt-1 text-xs font-medium text-warning tabular-nums">
                          Повернено {formatQuantity(item.returnedQuantity, item.unit)} на{" "}
                          {formatMoney(item.returnedTotal)}
                        </p>
                      )}
                    </div>
                    <p className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(item.total)}</p>
                  </li>
                );
              })}
            </Rows>
          </Section>

          {sale.returns.length > 0 && (
            <Section title="Повернення" flush>
              <Rows className="rounded-none border-0">
                {sale.returns.map((entry) => (
                  <li key={entry.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {entry.settlement === "EXCHANGE" ? "Обмін" : "Повернення"} {entry.number}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {[
                            formatDateTime(entry.returnedAt, timezone),
                            RETURN_REASON_LABELS[entry.reason].toLowerCase(),
                            entry.createdBy?.name,
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </p>
                      </div>
                      <p className="shrink-0 text-sm font-semibold tabular-nums">
                        {formatMoney(dec(entry.total).negated())}
                      </p>
                    </div>
                    <ul className="mt-1.5 grid gap-0.5 text-xs text-muted-foreground">
                      {entry.items.map((line) => {
                        const item = sale.items.find((candidate) => candidate.id === line.saleItemId);
                        return (
                          <li key={line.saleItemId + line.condition}>
                            {[item?.productName, item?.variantName].filter(Boolean).join(", ")}:{" "}
                            {formatQuantity(line.quantity, item?.unit)},{" "}
                            {RETURN_CONDITION_LABELS[line.condition].toLowerCase()}
                          </li>
                        );
                      })}
                    </ul>
                    {entry.comment && <p className="mt-1.5 text-xs break-words whitespace-pre-line">{entry.comment}</p>}
                    {entry.payments
                      .filter((payment) => payment.method !== "EXCHANGE")
                      .map((payment) => (
                        <p key={payment.method} className="mt-1.5 text-xs tabular-nums">
                          Повернуто кошти: {PAYMENT_METHOD_LABELS[payment.method].toLowerCase()},{" "}
                          {formatMoney(payment.amount)}
                        </p>
                      ))}
                    {entry.exchangeSale && (
                      <Link
                        href={`/sales/${entry.exchangeSale.id}`}
                        className="mt-2 inline-flex items-center gap-1.5 rounded text-sm font-medium underline underline-offset-4 hover:no-underline"
                      >
                        <ArrowLeftRight aria-hidden className="size-4" /> Новий чек {entry.exchangeSale.number} на{" "}
                        {formatMoney(entry.exchangeSale.total)}
                      </Link>
                    )}
                  </li>
                ))}
              </Rows>
            </Section>
          )}
        </Stack>

        <Stack>
          <Section title="Разом">
            <Facts>
              {discount.greaterThan(0) && <Fact label="Без знижки">{formatMoney(sale.subtotal)}</Fact>}
              {discount.greaterThan(0) && <Fact label="Знижка">{formatMoney(discount.negated())}</Fact>}
              <Fact label="Сума чека" strong className="text-lg">
                {formatMoney(sale.total)}
              </Fact>
              {dec(sale.returnedTotal).greaterThan(0) && (
                <>
                  <Fact label="Повернено">{formatMoney(dec(sale.returnedTotal).negated())}</Fact>
                  <Fact label="Виручка після повернень" strong>
                    {formatMoney(sale.netRevenue)}
                  </Fact>
                </>
              )}
              {sale.profit !== null && (
                <Fact label="Валовий прибуток" strong className="border-t pt-2.5">
                  {formatMoney(sale.profit)}
                </Fact>
              )}
            </Facts>
          </Section>
          <Section title="Оплата">
            <Facts>
              {payments.length === 0 && <Fact label="Оплати не було">{formatMoney(0)}</Fact>}
              {payments.map((payment) => (
                <Fact key={payment.id} label={PAYMENT_METHOD_LABELS[payment.method]}>
                  {formatMoney(payment.amount)}
                </Fact>
              ))}
              {sale.cashReceived !== null && (
                <Fact
                  label="Отримано готівкою"
                  hint={
                    dec(sale.cashReceived).greaterThan(cash)
                      ? `Решта ${formatMoney(dec(sale.cashReceived).minus(cash))}`
                      : "Без решти"
                  }
                >
                  {formatMoney(sale.cashReceived)}
                </Fact>
              )}
            </Facts>
          </Section>
          <Section title="Деталі">
            <Facts>
              <Fact label="Час">{formatDateTime(sale.soldAt, timezone)}</Fact>
              <Fact label="Продавець">{sale.createdBy.name}</Fact>
              <Fact label="Склад">{sale.warehouse.name}</Fact>
              {sale.exchangeReturn && (
                <Fact label="Обмін за чеком">
                  <Link
                    href={`/sales/${sale.exchangeReturn.saleId}`}
                    className="underline decoration-border underline-offset-4 hover:decoration-foreground"
                  >
                    {sale.exchangeReturn.number}
                  </Link>
                </Fact>
              )}
            </Facts>
            {sale.comment && (
              <p className="mt-3 border-t pt-3 text-sm break-words whitespace-pre-line text-muted-foreground">
                {sale.comment}
              </p>
            )}
          </Section>
          {can(ctx, "stock.view") && productLinks && (
            <Button asChild variant="outline">
              <Link href={`/stock/movements?reference=${id}`}>Рухи товару за цим чеком</Link>
            </Button>
          )}
        </Stack>
      </Columns>
    </>
  );
}
