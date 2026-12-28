"use client";

import { ClipboardList } from "lucide-react";
import { useRouter } from "next/navigation";
import type { POST } from "@/app/api/inventory/route";
import { FormDialog } from "@/components/form/form-dialog";
import { SelectField, TextareaField } from "@/components/form/fields";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { useAddParam } from "@/hooks/use-add-param";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { inventoryStartSchema } from "@/lib/schemas/stock";

interface StartInventoryProps {
  warehouses: { id: string; name: string; isDefault: boolean }[];
  categories: { id: string; name: string }[];
}

export function StartInventoryButton({ wide, ...props }: StartInventoryProps & { wide?: boolean }) {
  const [open, setOpen] = useAddParam();
  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        className={wide ? undefined : "max-lg:size-11 max-lg:px-0"}
        aria-label="Почати інвентаризацію"
      >
        <ClipboardList /> <span className={wide ? undefined : "max-lg:hidden"}>Почати інвентаризацію</span>
      </Button>
      {open && <StartInventoryDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function StartInventoryDialog({ warehouses, categories, onClose }: StartInventoryProps & { onClose: () => void }) {
  const router = useRouter();
  const form = useSchemaForm(inventoryStartSchema, {
    warehouseId: warehouses.find((warehouse) => warehouse.isDefault)?.id ?? warehouses[0]?.id ?? "",
    categoryId: "",
    comment: "",
  });
  const action = useAction<typeof POST>("POST", "/api/inventory", {
    idempotent: true,
    refresh: false,
    onSuccess: ({ id }) => router.push(`/inventory/${id}`),
    onProblem: (error) => applyFieldErrors(form, error),
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Нова інвентаризація"
      description="Продавати під час підрахунку можна: облікова кількість фіксується, коли ви рахуєте конкретний товар."
      form={form}
      action={action}
      submitLabel="Почати"
      what="початок інвентаризації"
      onSubmit={(values) => void action.run(values)}
    >
      <SelectField form={form} name="warehouseId" label="Склад">
        {warehouses.map((warehouse) => (
          <option key={warehouse.id} value={warehouse.id}>
            {warehouse.name}
          </option>
        ))}
      </SelectField>
      <SelectField form={form} name="categoryId" label="Що рахувати">
        <option value="">Усі товари</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
          </option>
        ))}
      </SelectField>
      <TextareaField form={form} name="comment" label="Коментар" optional rows={2} />
    </FormDialog>
  );
}
