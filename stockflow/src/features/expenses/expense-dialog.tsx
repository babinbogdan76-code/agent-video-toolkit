"use client";

import { useWatch } from "react-hook-form";
import type { PUT } from "@/app/api/expenses/[id]/route";
import type { POST as PayRoute } from "@/app/api/expenses/[id]/pay/route";
import type { POST } from "@/app/api/expenses/route";
import { DateField } from "@/components/form/date-field";
import { NumberField, SelectField, SwitchRow, TextField } from "@/components/form/fields";
import { FormDialog } from "@/components/form/form-dialog";
import { useSession } from "@/components/session";
import { Segmented } from "@/components/ui/segmented";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { CURRENCIES, type Currency, type RateTable } from "@/lib/domain/currency";
import { CURRENCY_SYMBOL, formatMoney, inputNumber, localDate } from "@/lib/format";
import { withSelected } from "@/lib/options";
import { typedNumber } from "@/lib/schemas/common";
import { expensePaymentSchema, expenseSchema } from "@/lib/schemas/finance";
import type { ExpenseListItem } from "@/server/services/expenses";

export interface ExpenseOptions {
  categories: { id: string; name: string; isOperating: boolean }[];
  suppliers: { id: string; name: string }[];
  rates: RateTable;
  /** Сьогоднішня дата за часом організації. */
  today: string;
  timezone: string;
}

const METHODS = [
  { value: "CASH", label: "Готівка" },
  { value: "CASHLESS", label: "Безготівка" },
] as const;

/** Нова витрата або зміна наявної. */
export function ExpenseDialog({
  expense,
  options,
  onClose,
}: {
  expense?: ExpenseListItem;
  options: ExpenseOptions;
  onClose: () => void;
}) {
  const { can } = useSession();
  const { rates, today, timezone } = options;
  const categories = withSelected(
    options.categories,
    expense && { id: expense.category_id, name: expense.category_name, isOperating: expense.is_operating },
  );
  const suppliers = withSelected(
    options.suppliers,
    can("suppliers.view") && expense?.supplier_id
      ? { id: expense.supplier_id, name: expense.supplier_name ?? "" }
      : null,
  );
  const rateFor = (currency: Currency): string => (currency === "UAH" ? "1" : inputNumber(rates[currency] ?? ""));
  const form = useSchemaForm(expenseSchema, {
    categoryId: expense?.category_id ?? "",
    amount: expense ? inputNumber(expense.amount) : "",
    currency: expense?.currency ?? "UAH",
    exchangeRate: expense ? inputNumber(expense.exchange_rate) : "1",
    expenseDate: expense?.expense_date.slice(0, 10) ?? today,
    description: expense?.description ?? "",
    supplierId: expense?.supplier_id ?? "",
    payment: expense
      ? expense.method && expense.paid_at
        ? { method: expense.method, paidAt: localDate(expense.paid_at, timezone) }
        : null
      : { method: "CASH", paidAt: today },
  });
  const [categoryId, currency, amount, rate, date, payment] = useWatch({
    control: form.control,
    name: ["categoryId", "currency", "amount", "exchangeRate", "expenseDate", "payment"],
  });
  const shared = {
    onSuccess: onClose,
    onProblem: (error: Parameters<typeof applyFieldErrors>[1]) => applyFieldErrors(form, error),
  };
  const create = useAction<typeof POST>("POST", "/api/expenses", {
    ...shared,
    idempotent: true,
    success: "Витрату додано",
  });
  const update = useAction<typeof PUT>("PUT", `/api/expenses/${expense?.id}`, {
    ...shared,
    success: "Витрату змінено",
  });
  const category = categories.find((item) => item.id === categoryId);
  const base = typedNumber(amount)?.times(typedNumber(rate) ?? 0);

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={expense ? "Змінити витрату" : "Нова витрата"}
      form={form}
      action={expense ? update : create}
      what="витрату"
      submitLabel={expense ? "Зберегти" : "Додати витрату"}
      onSubmit={(values) => void (expense ? update : create).run(values)}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
        <NumberField
          form={form}
          name="amount"
          label="Сума"
          suffix={CURRENCY_SYMBOL[currency ?? "UAH"]}
          autoFocus={!expense}
        />
        <SelectField
          form={form}
          name="currency"
          label="Валюта"
          onChange={(event) => {
            const next = event.target.value as Currency;
            form.setValue("currency", next, { shouldDirty: true });
            form.setValue("exchangeRate", rateFor(next), { shouldDirty: true });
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
          hint={base ? `Разом ${formatMoney(base)}` : undefined}
        />
      )}
      <SelectField
        form={form}
        name="categoryId"
        label="Категорія"
        hint={
          category && !category.isOperating
            ? "На прибуток не впливає: закуплений товар уже враховано через собівартість продажів."
            : undefined
        }
      >
        <option value="">Оберіть категорію</option>
        {categories.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </SelectField>
      <TextField
        form={form}
        name="description"
        label="Опис"
        optional
        autoComplete="off"
        placeholder="За що заплатили"
      />
      <DateField
        form={form}
        name="expenseDate"
        label="Дата витрати"
        hint="До якого дня віднести витрату у звіті про прибуток"
      />
      {suppliers.length > 0 && (
        <SelectField form={form} name="supplierId" label="Постачальник" optional>
          <option value="">Без постачальника</option>
          {suppliers.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </SelectField>
      )}
      <div className="rounded-xl border px-3.5">
        <SwitchRow
          label="Оплачено"
          hint={payment ? undefined : "Витрата потрапить у непогашені платежі"}
          checked={Boolean(payment)}
          onCheckedChange={(paid) =>
            form.setValue("payment", paid ? { method: "CASH", paidAt: date && date <= today ? date : today } : null, {
              shouldDirty: true,
            })
          }
        />
        {payment && (
          <div className="grid gap-3 border-t py-3.5">
            <Segmented
              label="Спосіб оплати"
              value={payment.method}
              options={[...METHODS]}
              onValueChange={(method) => form.setValue("payment.method", method, { shouldDirty: true })}
            />
            <DateField form={form} name="payment.paidAt" label="Дата оплати" max={today} />
          </div>
        )}
      </div>
    </FormDialog>
  );
}

/** Оплата раніше записаної витрати. */
export function ExpensePaymentDialog({
  expense,
  today,
  onClose,
}: {
  expense: ExpenseListItem;
  today: string;
  onClose: () => void;
}) {
  const form = useSchemaForm(expensePaymentSchema, { method: "CASHLESS", paidAt: today });
  const method = useWatch({ control: form.control, name: "method" });
  const action = useAction<typeof PayRoute>("POST", `/api/expenses/${expense.id}/pay`, {
    idempotent: true,
    success: "Оплату збережено",
    onSuccess: onClose,
    onProblem: (error) => applyFieldErrors(form, error),
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Оплатити витрату"
      description={`${expense.category_name}, ${formatMoney(expense.amount, expense.currency)}`}
      form={form}
      action={action}
      what="оплату"
      submitLabel="Зберегти оплату"
      onSubmit={(values) => void action.run(values)}
    >
      <Segmented
        label="Спосіб оплати"
        value={method}
        options={[...METHODS]}
        onValueChange={(value) => form.setValue("method", value, { shouldDirty: true })}
      />
      <DateField form={form} name="paidAt" label="Дата оплати" max={today} />
    </FormDialog>
  );
}
