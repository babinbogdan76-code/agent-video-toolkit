"use client";

import { Ban, Plus, Undo2 } from "lucide-react";
import { useState } from "react";
import type { DELETE } from "@/app/api/purchases/[id]/payments/[paymentId]/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { Fact, Facts, Section } from "@/components/layout/page";
import { Split } from "@/components/layout/split";
import { Button } from "@/components/ui/button";
import { PaymentDialog } from "@/features/purchases/payment-dialog";
import { dec } from "@/lib/decimal";
import type { Currency, RateTable } from "@/lib/domain/currency";
import { formatDate, formatMoney } from "@/lib/format";
import { PAYMENT_METHOD_LABELS } from "@/lib/labels";
import { cn } from "@/lib/utils";
import type { PurchaseDetails } from "@/server/services/purchases";

interface PurchasePaymentsProps {
  purchase: Pick<PurchaseDetails, "id" | "number" | "status" | "currency" | "exchangeRate" | "payments" | "balance">;
  canPay: boolean;
  rates: RateTable;
  today: string;
  timezone: string;
}

/** Оплата закупівлі: скільки сплачено, скільки винні, і всі платежі, зокрема анульовані. */
export function PurchasePayments({ purchase, canPay, rates, today, timezone }: PurchasePaymentsProps) {
  const [dialog, setDialog] = useState<"OUT" | "IN" | null>(null);
  const { balance, currency } = purchase;
  const outstanding = dec(balance.outstanding);
  const overpaid = dec(balance.overpaid);
  const draft = purchase.status === "DRAFT";
  const money = (value: string): string => formatMoney(value, currency as Currency);

  return (
    <Section
      title="Оплата"
      actions={
        canPay &&
        !draft && (
          <span className="flex gap-1.5">
            {dec(balance.paid).greaterThan(0) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("IN")}
                aria-label="Повернення від постачальника"
              >
                <Undo2 />
              </Button>
            )}
            {outstanding.greaterThan(0) && (
              <Button variant="secondary" size="sm" onClick={() => setDialog("OUT")}>
                <Plus /> Оплатити
              </Button>
            )}
          </span>
        )
      }
    >
      <Facts>
        <Fact label="Сплачено">{money(balance.paid)}</Fact>
        {dec(balance.debt).greaterThan(0) && (
          <Fact label="Борг" hint="Отримано, але не оплачено">
            <span className="font-semibold text-warning">{money(balance.debt)}</span>
          </Fact>
        )}
        <Fact label={overpaid.greaterThan(0) ? "Переплата" : "Залишилося сплатити"} strong>
          {overpaid.greaterThan(0) ? (
            <span className="text-warning">{money(balance.overpaid)}</span>
          ) : outstanding.greaterThan(0) ? (
            money(balance.outstanding)
          ) : draft || purchase.status === "CANCELLED" ? (
            "–"
          ) : (
            "Оплачено повністю"
          )}
        </Fact>
      </Facts>
      {draft && <p className="mt-3 text-xs text-muted-foreground">Оплату можна внести після замовлення.</p>}
      {purchase.payments.length > 0 && (
        <ul className="-mx-4 mt-4 -mb-4 divide-y border-t">
          {purchase.payments.map((payment) => {
            const voided = Boolean(payment.voidedAt);
            return (
              <li key={payment.id} className="flex items-center gap-3 px-4 py-2.5">
                <Split
                  as="span"
                  className="items-center"
                  end={
                    <span className={cn("tabular-nums", voided && "text-muted-foreground line-through")}>
                      <span className="block text-sm font-semibold">
                        {payment.direction === "IN" && "+"}
                        {formatMoney(payment.amount, payment.currency)}
                      </span>
                      {payment.currency !== currency && (
                        <span className="block text-xs text-muted-foreground">
                          {money(payment.settledAmount ?? "0")}
                        </span>
                      )}
                    </span>
                  }
                >
                  <span className={cn("block text-sm font-medium", voided && "text-muted-foreground line-through")}>
                    {payment.direction === "OUT" ? "Оплата" : "Повернення від постачальника"}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {[
                      formatDate(payment.paidAt, timezone),
                      PAYMENT_METHOD_LABELS[payment.method].toLowerCase(),
                      payment.comment,
                      voided && "анульовано",
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </Split>
                {canPay && !voided && (
                  <ConfirmAction<typeof DELETE>
                    method="DELETE"
                    url={`/api/purchases/${purchase.id}/payments/${payment.id}`}
                    title="Анулювати платіж?"
                    description={`${formatMoney(payment.amount, payment.currency)} за закупівлею ${purchase.number}. Запис лишиться в історії, а борг і рух коштів перерахуються.`}
                    confirmLabel="Анулювати"
                    destructive
                    success="Платіж анульовано"
                    trigger={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Анулювати платіж"
                        className="-mr-2 text-muted-foreground"
                      >
                        <Ban />
                      </Button>
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {dialog && (
        <PaymentDialog
          purchase={{ id: purchase.id, currency: currency as Currency, exchangeRate: purchase.exchangeRate }}
          direction={dialog}
          amount={dialog === "OUT" ? balance.outstanding : balance.overpaid}
          rates={rates}
          today={today}
          onClose={() => setDialog(null)}
        />
      )}
    </Section>
  );
}
