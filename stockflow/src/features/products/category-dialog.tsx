"use client";

import type { POST } from "@/app/api/categories/route";
import type { PUT } from "@/app/api/categories/[id]/route";
import { FormDialog } from "@/components/form/form-dialog";
import { SelectField, TextField } from "@/components/form/fields";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { categorySchema } from "@/lib/schemas/catalog";

interface CategoryDialogProps {
  onClose: () => void;
  /** Категорії верхнього рівня: лише вони можуть мати підкатегорії. */
  parents: { id: string; name: string }[];
  category?: { id: string; name: string; parentId: string | null; hasChildren: boolean };
  initialParentId?: string;
  onSaved?: (category: { id: string; name: string; parentId: string | null }) => void;
}

export function CategoryDialog({ onClose, parents, category, initialParentId = "", onSaved }: CategoryDialogProps) {
  const form = useSchemaForm(categorySchema, {
    name: category?.name ?? "",
    parentId: category?.parentId ?? initialParentId,
  });
  const finish = (saved: { id: string }): void => {
    onSaved?.({ id: saved.id, name: form.getValues("name").trim(), parentId: form.getValues("parentId") || null });
    onClose();
  };
  const options = {
    success: category ? "Категорію змінено" : "Категорію додано",
    onProblem: (error: Parameters<typeof applyFieldErrors>[1]) => applyFieldErrors(form, error),
  };
  const create = useAction<typeof POST>("POST", "/api/categories", { ...options, onSuccess: finish });
  const update = useAction<typeof PUT>("PUT", `/api/categories/${category?.id}`, {
    ...options,
    onSuccess: () => finish({ id: category!.id }),
  });

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={category ? "Змінити категорію" : "Нова категорія"}
      form={form}
      action={category ? update : create}
      submitLabel={category ? "Зберегти" : "Додати"}
      onSubmit={(values) => void (category ? update : create).run(values)}
    >
      <TextField form={form} name="name" label="Назва" autoFocus />
      {!category?.hasChildren && (
        <SelectField
          form={form}
          name="parentId"
          label="Входить до категорії"
          hint="Залиште порожнім для категорії верхнього рівня."
        >
          <option value="">Верхній рівень</option>
          {parents
            .filter((parent) => parent.id !== category?.id)
            .map((parent) => (
              <option key={parent.id} value={parent.id}>
                {parent.name}
              </option>
            ))}
        </SelectField>
      )}
    </FormDialog>
  );
}
