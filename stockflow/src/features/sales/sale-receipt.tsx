"use client";

import { CircleCheck, ReceiptText } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ResponsiveDialog } from "@/components/feedback/responsive-dialog";
import { Figure } from "@/components/figure";
import { Fact, Facts } from "@/components/layout/page";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { dec } from "@/lib/decimal";
import { POSITIONS_FORMS, formatCount, formatDateTime, formatMoney } from "@/lib/format";
import { PAYMENT_METHOD_LABELS } from "@/lib/labels";
import type { SaleSummary } from "@/server/services/sales";

/**
 * Нетерплячий другий дотик до «Провести продаж» припадає вже на чек, який відкрився на тому самому місці.
 * Поки людина не встигла його побачити, чек не закривається: у ньому решта, яку треба віддати. Весь цей час кнопка
 * бліда, щоб дотик, на який вона ще не відповідає, не здавався загубленим.
 */
const UNSEEN_MS = 700;

/** Короткий підсумок після продажу у вигляді паперового чека. Решта найбільша: її треба віддати зараз. */
export function SaleReceipt({ sale, onClose }: { sale: SaleSummary; onClose: () => void }) {
  const { timezone, can } = useSession();
  const change = sale.change === null ? null : dec(sale.change);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSeen(true), UNSEEN_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const close = (): void => {
    if (seen) onClose();
  };
  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => !open && close()}
      title="Продаж проведено"
      footer={
        <>
          <Button asChild variant="secondary">
            <Link href={`/sales/${sale.id}`}>
              <ReceiptText /> Чек
            </Link>
          </Button>
          <Button variant="sale" onClick={close} aria-disabled={!seen} autoFocus>
            Новий продаж
          </Button>
        </>
      }
    >
      <div className="@container mx-auto max-w-sm bg-muted px-5 pt-5 pb-8 receipt-edge">
        <p className="flex items-center justify-center gap-2 text-sm font-medium text-success">
          <CircleCheck aria-hidden className="size-5" /> {sale.number}
        </p>
        <p className="mt-2 text-center">
          <Figure className="fit-figure leading-none">{formatMoney(sale.total)}</Figure>
        </p>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          {formatDateTime(sale.soldAt, timezone)}, {formatCount(sale.itemsCount, POSITIONS_FORMS)}
        </p>
        {change?.greaterThan(0) && (
          <p className="@container mt-4 flex flex-wrap items-baseline justify-between gap-x-3 rounded-xl bg-sale px-4 py-3 text-sale-foreground">
            <span className="font-semibold">Решта</span>
            <Figure className="ml-auto fit-2xl">{formatMoney(change)}</Figure>
          </p>
        )}
        <Facts className="mt-4 border-t border-dashed border-input pt-4 text-sm">
          {dec(sale.discount).greaterThan(0) && <Fact label="Знижка">{formatMoney(dec(sale.discount).negated())}</Fact>}
          {sale.payments.map((payment) => (
            <Fact key={payment.method} label={PAYMENT_METHOD_LABELS[payment.method]}>
              {formatMoney(payment.amount)}
            </Fact>
          ))}
          <Fact label="Склад">{sale.warehouseName}</Fact>
          {can("costs.view") && sale.profit !== null && (
            <Fact label="Валовий прибуток" strong>
              {formatMoney(sale.profit)}
            </Fact>
          )}
        </Facts>
      </div>
    </ResponsiveDialog>
  );
}
