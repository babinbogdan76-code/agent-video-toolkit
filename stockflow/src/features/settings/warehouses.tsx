"use client";

import { Archive, Ellipsis, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { useState } from "react";
import type { POST as DefaultRoute } from "@/app/api/warehouses/[id]/default/route";
import type { DELETE, PUT } from "@/app/api/warehouses/[id]/route";
import type { POST } from "@/app/api/warehouses/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { TextField } from "@/components/form/fields";
import { FormDialog } from "@/components/form/form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type ActionOptions, useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { warehouseSchema } from "@/lib/schemas/stock";

interface Warehouse {
  id: string;
  name: string;
  address: string | null;
  isDefault: boolean;
}

function WarehouseDialog({ warehouse, onClose }: { warehouse?: Warehouse; onClose: () => void }) {
  const form = useSchemaForm(warehouseSchema, { name: warehouse?.name ?? "", address: warehouse?.address ?? "" });
  const shared = { onSuccess: onClose, onProblem: (error) => applyFieldErrors(form, error) } satisfies Pick<
    ActionOptions<typeof POST>,
    "onProblem"
  > & { onSuccess: () => void };
  const create = useAction<typeof POST>("POST", "/api/warehouses", { ...shared, success: "Склад додано" });
  const update = useAction<typeof PUT>("PUT", `/api/warehouses/${warehouse?.id}`, {
    ...shared,
    success: "Склад змінено",
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={warehouse ? "Змінити склад" : "Новий склад"}
      form={form}
      action={warehouse ? update : create}
      submitLabel={warehouse ? "Зберегти" : "Додати"}
      onSubmit={(values) => void (warehouse ? update : create).run(values)}
    >
      <TextField form={form} name="name" label="Назва" autoFocus autoComplete="off" />
      <TextField form={form} name="address" label="Адреса" optional autoComplete="off" />
    </FormDialog>
  );
}

export function AddWarehouseButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)} className="max-lg:size-11 max-lg:px-0" aria-label="Додати склад">
        <Plus /> <span className="max-lg:hidden">Додати склад</span>
      </Button>
      {open && <WarehouseDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function WarehouseList({ warehouses, archived }: { warehouses: Warehouse[]; archived: string[] }) {
  const [dialog, setDialog] = useState<{ kind: "edit" | "delete"; warehouse: Warehouse } | null>(null);
  const makeDefault = useAction<typeof DefaultRoute>("POST", "/api/warehouses", { success: "Основний склад змінено" });
  const close = (): void => setDialog(null);
  return (
    <div className="lg:max-w-2xl">
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
        {warehouses.map((warehouse) => (
          <li key={warehouse.id} className="flex min-h-14 items-center gap-2 py-2 pr-2 pl-4">
            <div className="min-w-0 flex-1">
              <p className="font-medium break-words">{warehouse.name}</p>
              {warehouse.address && <p className="text-xs break-words text-muted-foreground">{warehouse.address}</p>}
            </div>
            {warehouse.isDefault && <Badge>Основний</Badge>}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  pending={makeDefault.pending}
                  aria-label={`Дії зі складом «${warehouse.name}»`}
                >
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setDialog({ kind: "edit", warehouse })}>
                  <Pencil /> Змінити
                </DropdownMenuItem>
                {!warehouse.isDefault && (
                  <>
                    <DropdownMenuItem
                      onSelect={() => void makeDefault.run(undefined, `/api/warehouses/${warehouse.id}/default`)}
                    >
                      <Star /> Зробити основним
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ kind: "delete", warehouse })}>
                      <Trash2 /> Видалити
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      <p className="mt-3 px-1 text-xs text-pretty text-muted-foreground">
        Основний склад підставляється у продаж, надходження та початкові залишки нових товарів.
      </p>
      {archived.length > 0 && (
        <p className="mt-2 flex gap-2 px-1 text-xs text-pretty text-muted-foreground">
          <Archive aria-hidden className="size-4 shrink-0" /> В архіві, бо мають історію: {archived.join(", ")}
        </p>
      )}
      {dialog?.kind === "edit" && <WarehouseDialog warehouse={dialog.warehouse} onClose={close} />}
      {dialog?.kind === "delete" && (
        <ConfirmAction<typeof DELETE>
          open
          onOpenChange={(open) => !open && close()}
          method="DELETE"
          url={`/api/warehouses/${dialog.warehouse.id}`}
          title={`Видалити склад «${dialog.warehouse.name}»?`}
          description="Видалити можна лише порожній склад. Якщо за ним уже були операції, він перейде в архів, а історія залишиться."
          confirmLabel="Видалити"
          destructive
          success={(result) => (result.archived ? "Склад перенесено в архів" : "Склад видалено")}
          onSuccess={close}
        />
      )}
    </div>
  );
}
