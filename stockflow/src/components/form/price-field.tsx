"use client";

import { type FieldError, type FieldPath, type FieldValues, type UseFormReturn, get } from "react-hook-form";
import { Field } from "@/components/form/field";
import { NumberInput } from "@/components/form/fields";
import { Select } from "@/components/ui/select";
import { CURRENCIES } from "@/lib/domain/currency";
import { CURRENCY_NAMES } from "@/lib/labels";

interface PriceFieldProps<V extends FieldValues, T> {
  form: UseFormReturn<V, unknown, T>;
  name: FieldPath<V>;
  currencyName: FieldPath<V>;
  label: string;
  hint?: React.ReactNode;
  required?: boolean;
  optional?: boolean;
  className?: string;
}

/** Сума разом із валютою. */
export function PriceField<V extends FieldValues, T>({
  form,
  name,
  currencyName,
  label,
  hint,
  required,
  optional,
  className,
}: PriceFieldProps<V, T>) {
  const error = (get(form.formState.errors, name) as FieldError | undefined)?.message;
  return (
    <Field label={label} hint={hint} required={required} optional={optional} error={error} className={className}>
      {(control) => (
        <span className="grid grid-cols-[minmax(0,1fr)_5.75rem] gap-2">
          <NumberInput {...control} {...form.register(name)} />
          <Select aria-label={`Валюта: ${label.toLowerCase()}`} {...form.register(currencyName)}>
            {CURRENCIES.map((code) => (
              <option key={code} value={code} title={CURRENCY_NAMES[code]}>
                {code}
              </option>
            ))}
          </Select>
        </span>
      )}
    </Field>
  );
}
