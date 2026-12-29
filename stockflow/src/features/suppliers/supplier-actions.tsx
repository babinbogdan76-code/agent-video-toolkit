"use client";

import { Archive, ArchiveRestore, Ellipsis, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { POST as ArchiveRoute } from "@/app/api/suppliers/[id]/archive/route";
import type { DELETE } from "@/app/api/suppliers/[id]/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SupplierDialog, type SupplierValues } from "@/features/suppliers/supplier-dialog";

export function AddSupplierButton({ wide }: { wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        className={wide ? undefined : "max-lg:size-11 max-lg:px-0"}
        aria-label="Додати постачальника"
      >
        <Plus /> <span className={wide ? undefined : "max-lg:hidden"}>Додати постачальника</span>
      </Button>
      {open && (
        <SupplierDialog
          onClose={() => setOpen(false)}
          onSaved={(supplier) => router.push(`/suppliers/${supplier.id}`)}
        />
      )}
    </>
  );
}

export function SupplierActions({ supplier, archived }: { supplier: SupplierValues; archived: boolean }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"edit" | "archive" | "delete" | null>(null);
  const onOpenChange = (open: boolean): void => {
    if (!open) setDialog(null);
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Дії з постачальником">
            <Ellipsis className="size-6" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDialog("edit")}>
            <Pencil /> Змінити
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog("archive")}>
            {archived ? <ArchiveRestore /> : <Archive />} {archived ? "Повернути з архіву" : "Перенести в архів"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
            <Trash2 /> Видалити
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "edit" && <SupplierDialog supplier={supplier} onClose={() => setDialog(null)} />}
      {dialog === "archive" && (
        <ConfirmAction<typeof ArchiveRoute>
          open
          onOpenChange={onOpenChange}
          method="POST"
          url={`/api/suppliers/${supplier.id}/archive`}
          body={{ archived: !archived }}
          title={archived ? "Повернути постачальника з архіву?" : "Перенести постачальника в архів?"}
          description={
            archived
              ? "Його знову можна буде вибрати в закупівлі."
              : "Його не можна буде вибрати в новій закупівлі. Історія та борги залишаться."
          }
          confirmLabel={archived ? "Повернути" : "Перенести"}
          success={archived ? "Постачальника повернуто" : "Постачальник в архіві"}
        />
      )}
      {dialog === "delete" && (
        <ConfirmAction<typeof DELETE>
          open
          onOpenChange={onOpenChange}
          method="DELETE"
          url={`/api/suppliers/${supplier.id}`}
          title={`Видалити постачальника «${supplier.name}»?`}
          description="Видалити можна лише постачальника без товарів, закупівель і витрат. Інакше перенесіть його в архів."
          confirmLabel="Видалити"
          destructive
          success="Постачальника видалено"
          leave={() => router.replace("/suppliers")}
        />
      )}
    </>
  );
}
