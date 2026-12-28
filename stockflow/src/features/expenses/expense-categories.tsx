"use client";

import { Ellipsis, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { DELETE, PUT } from "@/app/api/expense-categories/[id]/route";
import type { POST } from "@/app/api/expense-categories/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { SwitchField, TextField } from "@/components/form/fields";
import { FormDialog } from "@/components/form/form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { expenseCategorySchema } from "@/lib/schemas/finance";

interface Category {
  id: string;
  /** Стандартні категорії мають ключ: на них спираються звіти, тому змінити їх не можна. */
  key: string | null;
  name: string;
  isOperating: boolean;
}

function CategoryDialog({ category, onClose }: { category?: Category; onClose: () => void }) {
  const form = useSchemaForm(expenseCategorySchema, {
    name: category?.name ?? "",
    isOperating: category?.isOperating ?? true,
  });
  const shared = {
    onSuccess: onClose,
    onProblem: (error: Parameters<typeof applyFieldErrors>[1]) => applyFieldErrors(form, error),
  };
  const create = useAction<typeof POST>("POST", "/api/expense-categories", { ...shared, success: "Категорію додано" });
  const update = useAction<typeof PUT>("PUT", `/api/expense-categories/${category?.id}`, {
    ...shared,
    success: "Категорію змінено",
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={category ? "Змінити категорію" : "Нова категорія витрат"}
      form={form}
      action={category ? update : create}
      submitLabel={category ? "Зберегти" : "Додати"}
      onSubmit={(values) => void (category ? update : create).run(values)}
    >
      <TextField form={form} name="name" label="Назва" autoFocus autoComplete="off" />
      <SwitchField
        form={form}
        name="isOperating"
        label="Зменшує прибуток"
        hint="Вимкніть для платежів, які не є витратами бізнесу: наприклад, повернення позики."
      />
    </FormDialog>
  );
}

export function AddExpenseCategoryButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)} className="max-lg:size-11 max-lg:px-0" aria-label="Додати категорію">
        <Plus /> <span className="max-lg:hidden">Додати категорію</span>
      </Button>
      {open && <CategoryDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function ExpenseCategories({ categories }: { categories: Category[] }) {
  const [dialog, setDialog] = useState<{ kind: "edit" | "delete"; category: Category } | null>(null);
  const close = (): void => setDialog(null);
  return (
    <>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card lg:max-w-3xl">
        {categories.map((category) => (
          <li key={category.id} className="flex min-h-14 items-center gap-2 py-1.5 pr-2 pl-4">
            <div className="min-w-0 flex-1 py-1.5">
              <p className="font-medium break-words">{category.name}</p>
              <p className="text-xs text-muted-foreground">
                {category.isOperating ? "Зменшує прибуток" : "Не впливає на прибуток"}
              </p>
            </div>
            {category.key ? (
              <Badge className="mr-2">Стандартна</Badge>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={`Дії з категорією «${category.name}»`}>
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setDialog({ kind: "edit", category })}>
                    <Pencil /> Змінити
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ kind: "delete", category })}>
                    <Trash2 /> Видалити
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </li>
        ))}
      </ul>
      {dialog?.kind === "edit" && <CategoryDialog category={dialog.category} onClose={close} />}
      {dialog?.kind === "delete" && (
        <ConfirmAction<typeof DELETE>
          open
          onOpenChange={(open) => !open && close()}
          method="DELETE"
          url={`/api/expense-categories/${dialog.category.id}`}
          title={`Видалити категорію «${dialog.category.name}»?`}
          description="Записані в неї витрати залишаться у звітах під цією самою назвою."
          confirmLabel="Видалити"
          destructive
          success="Категорію видалено"
          onSuccess={close}
        />
      )}
    </>
  );
}
