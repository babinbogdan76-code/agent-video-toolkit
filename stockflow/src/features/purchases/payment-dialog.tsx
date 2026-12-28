"use client";

import { useWatch } from "react-hook-form";
import type { POST } from "@/app/api/purchases/[id]/payments/route";
import { DateField } from "@/components/form/date-field";
import { FormDialog } from "@/components/form/form-dialog";
import { NumberField, SelectField, TextField } from "@/components/form/fields";
import { Segmented } from "@/components/ui/segmented";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { dec } from "@/lib/decimal";
import { CURRENCIES, type Currency, type RateTable } from "@/lib/domain/currency";
import { CURRENCY_SYMBOL, formatMoney, inputNumber } from "@/lib/format";
import { typedNumber } from "@/lib/schemas/common";
import { purchasePaymentSchema } from "@/lib/schemas/purchases";

interface PaymentDialogProps {
  purchase: { id: string; currency: Currency; exchangeRate: string };
  direction: "OUT" | "IN";
  /** Скільки ще винні постачальнику або скільки йому переплачено, у валюті закупівлі. */
  amount: string;
  rates: RateTable;
  today: string;
  onClose: () => void;
}

/** Оплата постачальнику або повернення коштів від нього. Платити можна частинами та в іншій валюті. */
export function PaymentDialog({ purchase, direction, amount, rates, today, onClose }: PaymentDialogProps) {
  const rateFor = (currency: Currency): string => {
    if (currency === "UAH") return "1";
    return inputNumber(rates[currency] ?? (currency === purchase.currency ? purchase.exchangeRate : ""));
  };
  const form = useSchemaForm(purchasePaymentSchema, {
    direction,
    method: "CASHLESS",
    amount: dec(amount).isZero() ? "" : inputNumber(amount),
    currency: purchase.currency,
    exchangeRate: rateFor(purchase.currency),
    settledAmount: "",
    paidAt: today,
    comment: "",
  });
  const [currency, method, paid, rate] = useWatch({
    control: form.control,
    name: ["currency", "method", "amount", "exchangeRate"],
  });
  const action = useAction<typeof POST>("POST", `/api/purchases/${purchase.id}/payments`, {
    idempotent: true,
    success: direction === "OUT" ? "Оплату збережено" : "Повернення коштів збережено",
    onSuccess: onClose,
    onProblem: (error) => applyFieldErrors(form, error),
  });
  const other = currency !== purchase.currency;
  const paidNumber = typedNumber(paid);
  const rateNumber = currency === "UAH" ? dec(1) : typedNumber(rate);
  const base = paidNumber && rateNumber ? paidNumber.times(rateNumber) : null;
  const settled = base?.div(purchase.exchangeRate).toDecimalPlaces(2);

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={direction === "OUT" ? "Оплата постачальнику" : "Повернення від постачальника"}
      description={
        direction === "OUT"
          ? `Залишилося сплатити ${formatMoney(amount, purchase.currency)}`
          : dec(amount).greaterThan(0)
            ? `Переплата ${formatMoney(amount, purchase.currency)}`
            : undefined
      }
      form={form}
      action={action}
      what="платіж"
      submitLabel={direction === "OUT" ? "Зберегти оплату" : "Зберегти повернення"}
      onSubmit={(values) => void action.run(values)}
    >
      <Segmented
        label="Спосіб оплати"
        value={method}
        options={[
          { value: "CASHLESS", label: "Безготівка" },
          { value: "CASH", label: "Готівка" },
        ]}
        onValueChange={(value) => form.setValue("method", value, { shouldDirty: true })}
      />
      <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
        <NumberField form={form} name="amount" label="Сума" suffix={CURRENCY_SYMBOL[currency]} autoFocus />
        <SelectField
          form={form}
          name="currency"
          label="Валюта"
          onChange={(event) => {
            const next = event.target.value as Currency;
            form.setValue("currency", next, { shouldDirty: true });
            form.setValue("exchangeRate", rateFor(next), { shouldDirty: true });
            // Сума закриває той самий борг, тому перераховується у вибрану валюту.
            const nextRate = typedNumber(rateFor(next));
            if (base && nextRate && !nextRate.isZero())
              form.setValue("amount", inputNumber(base.div(nextRate).toDecimalPlaces(2)), { shouldDirty: true });
          }}
        >
          {CURRENCIES.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </SelectField>
      </div>
      {currency !== "UAH" && (
        <NumberField
          form={form}
          name="exchangeRate"
          label={`Курс, грн за 1 ${currency}`}
          hint={base ? `У касі: ${formatMoney(base)}` : undefined}
        />
      )}
      {other && (
        <NumberField
          form={form}
          name="settledAmount"
          label={`Закриває борг, ${CURRENCY_SYMBOL[purchase.currency]}`}
          optional
          placeholder={inputNumber(settled)}
          hint="Порожнє поле: порахуємо за курсом закупівлі."
        />
      )}
      <DateField form={form} name="paidAt" label="Дата" max={today} />
      <TextField form={form} name="comment" label="Коментар" optional autoComplete="off" placeholder="Номер платежу" />
    </FormDialog>
  );
}
