"use client";

import type { POST } from "@/app/api/suppliers/route";
import type { PUT } from "@/app/api/suppliers/[id]/route";
import { FormDialog } from "@/components/form/form-dialog";
import { SelectField, TextField, TextareaField } from "@/components/form/fields";
import { type ActionOptions, useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { CURRENCIES, type Currency } from "@/lib/domain/currency";
import { CURRENCY_NAMES } from "@/lib/labels";
import { supplierSchema } from "@/lib/schemas/catalog";

export interface SupplierValues {
  id: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  currency: Currency;
  notes: string | null;
}

interface SupplierDialogProps {
  onClose: () => void;
  supplier?: SupplierValues;
  onSaved?: (supplier: { id: string; name: string; currency: Currency }) => void;
}

export function SupplierDialog({ onClose, supplier, onSaved }: SupplierDialogProps) {
  const form = useSchemaForm(supplierSchema, {
    name: supplier?.name ?? "",
    contactName: supplier?.contactName ?? "",
    phone: supplier?.phone ?? "",
    email: supplier?.email ?? "",
    address: supplier?.address ?? "",
    currency: supplier?.currency ?? "UAH",
    notes: supplier?.notes ?? "",
  });
  const finish = (id: string): void => {
    onSaved?.({ id, name: form.getValues("name").trim(), currency: form.getValues("currency") ?? "UAH" });
    onClose();
  };
  const shared = {
    success: supplier ? "Постачальника змінено" : "Постачальника додано",
    onProblem: (error) => applyFieldErrors(form, error),
  } satisfies ActionOptions<unknown>;
  const create = useAction<typeof POST>("POST", "/api/suppliers", {
    ...shared,
    onSuccess: (created) => finish(created.id),
  });
  const update = useAction<typeof PUT>("PUT", `/api/suppliers/${supplier?.id}`, {
    ...shared,
    onSuccess: () => finish(supplier!.id),
  });

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={supplier ? "Змінити постачальника" : "Новий постачальник"}
      form={form}
      action={supplier ? update : create}
      submitLabel={supplier ? "Зберегти" : "Додати"}
      onSubmit={(values) => void (supplier ? update : create).run(values)}
    >
      <TextField form={form} name="name" label="Назва" autoComplete="organization" autoFocus />
      <SelectField form={form} name="currency" label="Валюта розрахунків" hint="Підставляється у нову закупівлю.">
        {CURRENCIES.map((code) => (
          <option key={code} value={code}>
            {code}, {CURRENCY_NAMES[code].toLowerCase()}
          </option>
        ))}
      </SelectField>
      <TextField form={form} name="contactName" label="Контактна особа" optional autoComplete="off" />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField form={form} name="phone" label="Телефон" optional type="tel" inputMode="tel" autoComplete="off" />
        <TextField
          form={form}
          name="email"
          label="Email"
          optional
          type="email"
          inputMode="email"
          autoCapitalize="none"
          autoComplete="off"
        />
      </div>
      <TextField form={form} name="address" label="Адреса" optional autoComplete="off" />
      <TextareaField form={form} name="notes" label="Примітки" optional rows={2} />
    </FormDialog>
  );
}
