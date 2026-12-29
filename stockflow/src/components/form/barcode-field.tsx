"use client";

import {
  type FieldError,
  type FieldPath,
  type FieldPathValue,
  type FieldValues,
  type UseFormReturn,
  get,
} from "react-hook-form";
import { Field } from "@/components/form/field";
import { ScanButton } from "@/components/scanner/scan-button";
import { Input } from "@/components/ui/input";
import { normalizeBarcode } from "@/lib/barcode";

/** Штрихкод можна зчитати камерою або ввести з клавіатури чи ручного сканера. */
export function BarcodeField<V extends FieldValues, T>({
  form,
  name,
  label = "Штрихкод",
  hint,
  className,
}: {
  form: UseFormReturn<V, unknown, T>;
  name: FieldPath<V>;
  label?: string;
  hint?: React.ReactNode;
  className?: string;
}) {
  const error = (get(form.formState.errors, name) as FieldError | undefined)?.message;
  return (
    <Field label={label} hint={hint} error={error} optional className={className}>
      {(control) => (
        <span className="relative block">
          <Input
            {...control}
            {...form.register(name)}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="pr-12"
            // Ручний сканер завершує код клавішею Enter: форма не повинна надсилатися.
            onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
          />
          <ScanButton
            className="absolute top-0 right-0 lg:size-10"
            onCode={(code) =>
              form.setValue(name, normalizeBarcode(code) as FieldPathValue<V, FieldPath<V>>, {
                shouldDirty: true,
                shouldValidate: true,
              })
            }
          />
        </span>
      )}
    </Field>
  );
}
