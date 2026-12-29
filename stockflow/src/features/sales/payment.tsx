"use client";

import { Figure } from "@/components/figure";
import { Field } from "@/components/form/field";
import { NumberInput } from "@/components/form/fields";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { type Dec, dec } from "@/lib/decimal";
import { formatMoney, inputNumber } from "@/lib/format";
import { PAYMENT_METHOD_LABELS } from "@/lib/labels";
import { limitScale, typedNumber } from "@/lib/schemas/common";

export interface PaymentDraft {
  mode: "CASH" | "CASHLESS" | "MIXED";
  /** Готівкова частина комбінованої оплати. */
  cash: string;
  /** Скільки готівки дав покупець. */
  received: string;
}
export const EMPTY_PAYMENT: PaymentDraft = { mode: "CASH", cash: "", received: "" };

export interface SettledPayment {
  payments: { method: "CASH" | "CASHLESS"; amount: string }[];
  cashReceived: string | null;
  change: Dec | null;
  problem: string | null;
}

/** Переводить вибір касира в платежі, сума яких точно дорівнює сумі до сплати. */
export function settlePayment(
  draft: PaymentDraft,
  due: Dec,
  options: { cashReceived: boolean } = { cashReceived: true },
): SettledPayment {
  const result: SettledPayment = { payments: [], cashReceived: null, change: null, problem: null };
  if (due.lessThanOrEqualTo(0)) return result;
  if (draft.mode === "MIXED") {
    const cash = typedNumber(draft.cash);
    if (!cash || cash.isZero() || cash.greaterThanOrEqualTo(due))
      return { ...result, problem: `Вкажіть готівкову частину, меншу за ${formatMoney(due)}` };
    return {
      ...result,
      payments: [
        { method: "CASH", amount: cash.toFixed() },
        { method: "CASHLESS", amount: due.minus(cash).toFixed() },
      ],
    };
  }
  const payments = [{ method: draft.mode, amount: due.toFixed() }];
  const received = options.cashReceived && draft.mode === "CASH" ? typedNumber(draft.received) : null;
  if (!received || received.isZero()) return { ...result, payments };
  if (received.lessThan(due))
    return { ...result, payments, problem: `Не вистачає ${formatMoney(due.minus(received))}` };
  return { ...result, payments, cashReceived: received.toDecimalPlaces(2).toFixed(), change: received.minus(due) };
}

/** Купюри, якими найімовірніше розрахуються: найближчі суми, кратні 50, 100, 200, 500 і 1000 гривень. */
const suggestions = (due: Dec): Dec[] => {
  const values = [50, 100, 200, 500, 1000]
    .map((note) => due.div(note).ceil().times(note))
    .filter((value) => value.greaterThan(due));
  return [...new Map(values.map((value) => [value.toFixed(), value])).values()]
    .sort((a, b) => a.comparedTo(b))
    .slice(0, 4);
};

interface PaymentFieldsProps {
  due: Dec;
  draft: PaymentDraft;
  onChange: (draft: PaymentDraft) => void;
  settled: SettledPayment;
  /** Поле «Отримано» з решткою: лише коли гроші платить покупець. */
  cashReceived?: boolean;
}

export function PaymentFields({ due, draft, onChange, settled, cashReceived = true }: PaymentFieldsProps) {
  if (due.lessThanOrEqualTo(0)) return null;
  const cash = typedNumber(draft.cash);
  return (
    <div className="grid gap-3">
      <Segmented
        label="Спосіб оплати"
        value={draft.mode}
        options={[
          { value: "CASH", label: PAYMENT_METHOD_LABELS.CASH },
          { value: "CASHLESS", label: PAYMENT_METHOD_LABELS.CASHLESS },
          { value: "MIXED", label: "Змішана" },
        ]}
        onValueChange={(mode) => onChange({ ...draft, mode })}
      />
      {draft.mode === "CASH" && cashReceived && (
        <div>
          <Field label="Отримано готівкою" optional error={settled.problem ?? undefined}>
            {(control) => (
              <NumberInput
                {...control}
                value={draft.received}
                suffix="₴"
                placeholder="Без решти"
                maxLength={12}
                onChange={(event) => onChange({ ...draft, received: limitScale(event.target.value) })}
              />
            )}
          </Field>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {suggestions(due).map((value) => (
              <Button
                key={value.toFixed()}
                variant={typedNumber(draft.received)?.equals(value) ? "default" : "outline"}
                size="sm"
                onClick={() => onChange({ ...draft, received: inputNumber(value) })}
              >
                {formatMoney(value)}
              </Button>
            ))}
          </div>
          {settled.change && (
            <p className="@container mt-3 flex flex-wrap items-baseline gap-x-3" aria-live="polite">
              <span className="text-muted-foreground">Решта</span>
              <Figure className="ml-auto fit-xl">{formatMoney(settled.change)}</Figure>
            </p>
          )}
        </div>
      )}
      {draft.mode === "MIXED" && (
        <>
          <Field label="Готівкою" error={draft.cash === "" ? undefined : (settled.problem ?? undefined)}>
            {(control) => (
              <NumberInput
                {...control}
                value={draft.cash}
                suffix="₴"
                maxLength={12}
                onChange={(event) => onChange({ ...draft, cash: limitScale(event.target.value) })}
              />
            )}
          </Field>
          <p className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Безготівково</span>
            <span className="font-semibold tabular-nums">
              {cash && cash.lessThan(due) ? formatMoney(due.minus(dec(cash))) : "–"}
            </span>
          </p>
        </>
      )}
    </div>
  );
}
