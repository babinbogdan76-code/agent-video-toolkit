import type { Metadata } from "next";
import Link from "next/link";
import { Notice } from "@/components/feedback/notice";
import { Columns, Fact, Facts, PageHeader, Rows, Section, Stack } from "@/components/layout/page";
import { Split } from "@/components/layout/split";
import { Phones } from "@/components/phones";
import { ProductThumb } from "@/components/product-thumb";
import { PurchaseActions } from "@/features/purchases/purchase-actions";
import { PurchasePayments } from "@/features/purchases/purchase-payments";
import { PurchaseStatusBadge } from "@/features/purchases/purchase-status";
import { dec } from "@/lib/decimal";
import { formatDate, formatDateTime, formatMoney, formatNumber, formatQuantity, localDate } from "@/lib/format";
import { ALLOCATION_LABELS, PURCHASE_COST_LABELS } from "@/lib/labels";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { orNotFound } from "@/server/page";
import { getPurchase } from "@/server/services/purchases";
import { loadRates } from "@/server/services/rates";

export const metadata: Metadata = { title: "Закупівля" };

export default async function PurchasePage({ params }: PageProps<"/purchases/[id]">) {
  const ctx = await requirePage("purchases.view");
  const { id } = await params;
  const { purchase, rates } = await orNotFound(id, () =>
    withTenant(ctx.tenantId, async (tx) => ({
      purchase: await getPurchase(tx, ctx, id),
      rates: await loadRates(tx, ctx),
    })),
  );
  const { timezone } = ctx.settings;
  const { currency } = purchase;
  const foreign = currency !== ctx.settings.baseCurrency;
  const started = purchase.receipts.length > 0;
  const today = localDate(new Date(), timezone);
  const late =
    purchase.expectedDate &&
    (purchase.status === "ORDERED" || purchase.status === "PARTIALLY_RECEIVED") &&
    String(purchase.expectedDate).slice(0, 10) < today;

  return (
    <>
      <PageHeader
        title={
          <>
            <span className="max-sm:hidden">Закупівля </span>
            {purchase.number}
          </>
        }
        back={{ href: "/purchases", label: "Закупівлі" }}
        actions={
          <PurchaseActions
            purchase={{
              id,
              number: purchase.number,
              status: purchase.status,
              currency,
              comment: purchase.comment,
              expectedDate: purchase.expectedDate ? String(purchase.expectedDate).slice(0, 10) : "",
              paid: purchase.payments.length > 0,
            }}
            shortage={purchase.shortage}
          />
        }
      >
        <div className="flex min-w-0 items-center gap-2.5 pb-1">
          <PurchaseStatusBadge status={purchase.status} />
          <span className="truncate text-sm text-muted-foreground">{purchase.supplier.name}</span>
        </div>
      </PageHeader>

      <Columns>
        <Stack className="max-xl:contents">
          {late && (
            <Notice kind="warning" title="Поставка запізнюється">
              Очікували {formatDate(purchase.expectedDate)}.
            </Notice>
          )}
          <Section title="Товари" flush>
            <Rows className="rounded-none border-0">
              {purchase.items.map((item) => {
                const left = dec(item.remaining);
                const received = dec(item.receivedQuantity);
                return (
                  <li key={item.id} className="px-4 py-3">
                    <div className="flex items-start gap-3">
                      <ProductThumb id={item.thumbId} className="size-11" />
                      <Split
                        end={
                          <>
                            <p className="text-sm font-semibold tabular-nums">
                              {formatMoney(item.lineTotal, currency)}
                            </p>
                            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                              {formatMoney(item.landedUnitCost)}
                              <span className="block">собівартість</span>
                            </p>
                          </>
                        }
                      >
                        <Link
                          href={`/products/${item.variant.product.id}`}
                          prefetch={false}
                          className="line-clamp-2 rounded text-sm font-medium underline-offset-4 hover:underline"
                        >
                          {item.name}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {[item.label, item.variant.sku].filter(Boolean).join(", ")}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                          {formatQuantity(item.quantity, item.variant.product.unit)} по{" "}
                          {formatMoney(item.unitPrice, currency)}
                        </p>
                      </Split>
                    </div>
                    {started && (
                      <p
                        className={
                          left.greaterThan(0) && purchase.status === "PARTIALLY_RECEIVED"
                            ? "mt-1.5 pl-14 text-xs font-medium text-warning"
                            : "mt-1.5 pl-14 text-xs text-muted-foreground"
                        }
                      >
                        {left.isZero()
                          ? "Отримано повністю"
                          : `Отримано ${formatQuantity(received)} з ${formatQuantity(item.quantity, item.variant.product.unit)}${purchase.status === "RECEIVED" ? ", решту не поставлено" : ""}`}
                      </p>
                    )}
                  </li>
                );
              })}
            </Rows>
          </Section>

          {purchase.receipts.length > 0 && (
            <Section title="Отримання" flush className="max-xl:order-2">
              <Rows className="rounded-none border-0">
                {purchase.receipts.map((receipt) => (
                  <li key={receipt.id} className="px-4 py-3">
                    <Split end={<p className="text-sm font-semibold tabular-nums">{formatMoney(receipt.totalCost)}</p>}>
                      <p className="text-sm font-medium">{formatDateTime(receipt.receivedAt, timezone)}</p>
                      <p className="text-xs text-muted-foreground">
                        {[receipt.warehouse.name, receipt.createdBy && `оформлено: ${receipt.createdBy.name}`]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                      <ul className="mt-1 text-xs text-muted-foreground">
                        {receipt.items.map((line) => {
                          const item = purchase.items.find((candidate) => candidate.variantId === line.variantId);
                          return item ? (
                            <li key={line.variantId}>
                              {[item.name, item.label].filter(Boolean).join(", ")}:{" "}
                              {formatQuantity(line.quantity, item.variant.product.unit)}
                            </li>
                          ) : null;
                        })}
                      </ul>
                      {receipt.comment && <p className="mt-1 text-xs break-words">{receipt.comment}</p>}
                    </Split>
                  </li>
                ))}
              </Rows>
            </Section>
          )}

          <Section title="Історія" flush className="max-xl:order-3">
            <Rows className="rounded-none border-0">
              {purchase.history.map((entry) => (
                <li key={entry.id} className="px-4 py-2.5">
                  <p className="text-sm break-words">{entry.summary}</p>
                  <p className="text-xs text-muted-foreground">
                    {[formatDateTime(entry.createdAt, timezone), entry.user?.name].filter(Boolean).join(", ")}
                  </p>
                </li>
              ))}
            </Rows>
          </Section>
        </Stack>

        <Stack className="max-xl:contents">
          <Section title="Разом" className="max-xl:order-1">
            <Facts>
              <Fact label="Товари">{formatMoney(purchase.subtotal, currency)}</Fact>
              {purchase.costs.map((cost) => (
                <Fact key={cost.id} label={PURCHASE_COST_LABELS[cost.type]} hint={cost.comment}>
                  {formatMoney(cost.amount, cost.currency)}
                  {cost.currency !== ctx.settings.baseCurrency && (
                    <span className="block text-xs text-muted-foreground">{formatMoney(cost.amountBase)}</span>
                  )}
                </Fact>
              ))}
              <Fact label="До сплати" strong className="border-t pt-2.5 text-lg">
                {formatMoney(purchase.total, currency)}
              </Fact>
              {foreign && <Fact label="У гривні">{formatMoney(purchase.totalBase)}</Fact>}
              {foreign && (
                <Fact label="Курс">{`${formatNumber(purchase.exchangeRate, { max: 4 })} ₴ за 1 ${currency}`}</Fact>
              )}
              {purchase.costs.length > 0 && (
                <Fact label="Розподіл витрат">{ALLOCATION_LABELS[purchase.allocationMethod]}</Fact>
              )}
            </Facts>
          </Section>
          <div className="min-w-0 max-xl:order-1">
            <PurchasePayments
              purchase={{
                id,
                number: purchase.number,
                status: purchase.status,
                currency,
                exchangeRate: purchase.exchangeRate,
                payments: purchase.payments,
                balance: purchase.balance,
              }}
              canPay={can(ctx, "purchases.pay")}
              rates={rates}
              today={today}
              timezone={timezone}
            />
          </div>
          <Section title="Умови" className="max-xl:order-2">
            <Facts>
              <Fact label="Постачальник">
                <Link
                  href={`/suppliers/${purchase.supplier.id}`}
                  className="underline decoration-border underline-offset-4 hover:decoration-foreground"
                >
                  {purchase.supplier.name}
                </Link>
              </Fact>
              {purchase.supplier.phone && (
                <Fact label="Телефон">
                  <span className="-my-2 block">
                    <Phones value={purchase.supplier.phone} className="py-2" />
                  </span>
                </Fact>
              )}
              <Fact label="Замовлено">{formatDate(purchase.orderDate)}</Fact>
              <Fact label="Очікувана доставка">
                {purchase.expectedDate ? formatDate(purchase.expectedDate) : "Не вказано"}
              </Fact>
              <Fact label="Склад">{purchase.warehouse.name}</Fact>
              {purchase.createdBy && <Fact label="Створено">{purchase.createdBy.name}</Fact>}
            </Facts>
            {purchase.comment && (
              <p className="mt-3 border-t pt-3 text-sm break-words whitespace-pre-line text-muted-foreground">
                {purchase.comment}
              </p>
            )}
          </Section>
        </Stack>
      </Columns>
    </>
  );
}
