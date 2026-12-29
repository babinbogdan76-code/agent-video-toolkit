"use client";

import { MessageSquare, Percent, WifiOff } from "lucide-react";
import { useState } from "react";
import { Notice } from "@/components/feedback/notice";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { Figure } from "@/components/figure";
import { Fact, Facts } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { CartLine, CartState, CartTotals, DiscountDraft } from "@/features/sales/cart";
import { CartLines, type StockCheck } from "@/features/sales/cart-lines";
import { DiscountEditor } from "@/features/sales/discount-editor";
import { type PaymentDraft, PaymentFields, type SettledPayment } from "@/features/sales/payment";
import { useOnline } from "@/hooks/use-online";
import { dec } from "@/lib/decimal";
import { formatMoney } from "@/lib/format";

interface CheckoutProps {
  lines: readonly CartLine[];
  state: CartState;
  totals: CartTotals;
  stock: StockCheck;
  canDiscount: boolean;
  payment: PaymentDraft;
  settled: SettledPayment;
  /** Відмова сервера: змінилася ціна або забракло товару. */
  problem: string | null;
  action: React.ComponentProps<typeof Unconfirmed>["action"] & { pending: boolean };
  onLine: React.ComponentProps<typeof CartLines>["onChange"];
  onRemove: (id: string) => void;
  onDiscount: (discount: DiscountDraft) => void;
  onComment: (comment: string) => void;
  onPayment: (payment: PaymentDraft) => void;
}

/** Чек перед оплатою: товари, знижка, коментар і спосіб оплати. Однаковий на телефоні та комп'ютері. */
export function Checkout({
  lines,
  state,
  totals,
  stock,
  canDiscount,
  payment,
  settled,
  problem,
  action,
  onLine,
  onRemove,
  onDiscount,
  onComment,
  onPayment,
}: CheckoutProps) {
  const online = useOnline();
  const [commenting, setCommenting] = useState(false);
  const { cart } = totals;
  const discounted = cart && cart.itemDiscount.plus(cart.cartDiscount).greaterThan(0);
  const showComment = commenting || state.comment !== "";

  return (
    <div className="grid grid-cols-1 gap-4">
      <Unconfirmed action={action} what="продаж" />
      {problem && (
        <Notice kind="danger" title="Продаж не проведено">
          {problem}
        </Notice>
      )}
      <div
        inert={action.pending || action.unconfirmed}
        className="grid grid-cols-1 gap-4 transition-opacity inert:opacity-60"
      >
        <CartLines
          lines={lines}
          totals={totals}
          stock={stock}
          canDiscount={canDiscount}
          onChange={onLine}
          onRemove={onRemove}
        />

        <div className="grid gap-3 border-t pt-4">
          {((canDiscount && !state.discount) || !showComment) && (
            <div className="-mx-3 flex flex-wrap gap-1">
              {canDiscount && !state.discount && (
                <Button variant="ghost" size="sm" onClick={() => onDiscount({ type: "PERCENT", value: "" })}>
                  <Percent /> Знижка на чек
                </Button>
              )}
              {!showComment && (
                <Button variant="ghost" size="sm" onClick={() => setCommenting(true)}>
                  <MessageSquare /> Коментар
                </Button>
              )}
            </div>
          )}
          {state.discount && canDiscount && (
            <div>
              <p className="mb-1.5 text-sm font-medium">Знижка на весь чек</p>
              <DiscountEditor value={state.discount} onChange={onDiscount} label="Знижка на весь чек" />
            </div>
          )}
          {showComment && (
            <Textarea
              aria-label="Коментар до продажу"
              placeholder="Коментар до продажу"
              rows={2}
              maxLength={500}
              autoFocus={commenting}
              value={state.comment}
              onChange={(event) => onComment(event.target.value)}
              onBlur={() => setCommenting(false)}
            />
          )}
          {totals.problem && (
            <p role="alert" className="text-xs font-medium text-destructive">
              {totals.problem}
            </p>
          )}
          <Facts>
            {discounted && (
              <>
                <Fact label="Разом">{formatMoney(cart.subtotal)}</Fact>
                <Fact label="Знижка">{formatMoney(cart.itemDiscount.plus(cart.cartDiscount).negated())}</Fact>
              </>
            )}
            <div className="@container flex flex-wrap items-end justify-between gap-x-4 max-lg:hidden">
              <dt className="font-semibold">До сплати</dt>
              <dd className="ml-auto">
                <Figure className="fit-2xl leading-none">{cart ? formatMoney(cart.total) : "–"}</Figure>
              </dd>
            </div>
          </Facts>
          <PaymentFields due={cart?.total ?? dec(0)} draft={payment} onChange={onPayment} settled={settled} />
        </div>
      </div>
      {!online && (
        <p role="status" className="flex items-start gap-2.5 text-sm text-pretty">
          <WifiOff aria-hidden className="size-5 shrink-0 text-warning" />
          Немає інтернету. Продаж можна провести лише онлайн, а кошик збережено на цьому пристрої.
        </p>
      )}
    </div>
  );
}
