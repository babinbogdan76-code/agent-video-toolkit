"use client";

import { Ellipsis, FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { DELETE } from "@/app/api/categories/[id]/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CategoryDialog } from "@/features/products/category-dialog";
import { PRODUCTS_FORMS, formatCount } from "@/lib/format";
import type { CategoryNode } from "@/server/services/categories";
import { cn } from "@/lib/utils";

type Dialog =
  | { kind: "create"; parentId?: string }
  | { kind: "edit"; category: CategoryNode }
  | { kind: "delete"; category: CategoryNode };

export function AddCategoryButton({ parents, wide }: { parents: { id: string; name: string }[]; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        className={wide ? undefined : "max-lg:size-11 max-lg:px-0"}
        aria-label="Додати категорію"
      >
        <Plus /> <span className={wide ? undefined : "max-lg:hidden"}>Додати категорію</span>
      </Button>
      {open && <CategoryDialog parents={parents} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Два рівні категорій. Кількість веде до товарів цієї категорії. */
export function CategoryTree({ tree }: { tree: CategoryNode[] }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const parents = tree.filter((node) => !node.parentId).map(({ id, name }) => ({ id, name }));
  const close = (): void => setDialog(null);

  const row = (node: CategoryNode, child: boolean) => (
    <div className={cn("flex min-h-14 items-center gap-2 py-1.5 pr-2", child ? "pl-10" : "pl-4")}>
      <Link href={`/products?category=${node.id}`} prefetch={false} className="min-w-0 flex-1 rounded-lg py-1.5">
        <span className={cn("block break-words", !child && "font-medium")}>{node.name}</span>
        <span className="block text-xs text-muted-foreground">{formatCount(node.productCount, PRODUCTS_FORMS)}</span>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`Дії з категорією «${node.name}»`}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {!child && !node.parentId && (
            <DropdownMenuItem onSelect={() => setDialog({ kind: "create", parentId: node.id })}>
              <FolderPlus /> Додати підкатегорію
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setDialog({ kind: "edit", category: node })}>
            <Pencil /> Змінити
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ kind: "delete", category: node })}>
            <Trash2 /> Видалити
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return (
    <>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card lg:max-w-3xl">
        {tree.map((node) => (
          <li key={node.id}>
            {row(node, false)}
            {node.children.length > 0 && (
              <ul className="pb-1">
                {node.children.map((child) => (
                  <li key={child.id}>{row(child, true)}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {dialog?.kind === "create" && (
        <CategoryDialog parents={parents} initialParentId={dialog.parentId} onClose={close} />
      )}
      {dialog?.kind === "edit" && (
        <CategoryDialog
          parents={parents}
          category={{ ...dialog.category, hasChildren: dialog.category.children.length > 0 }}
          onClose={close}
        />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmAction<typeof DELETE>
          open
          onOpenChange={(open) => !open && close()}
          method="DELETE"
          url={`/api/categories/${dialog.category.id}`}
          title={`Видалити категорію «${dialog.category.name}»?`}
          description="Видалити можна лише порожню категорію."
          confirmLabel="Видалити"
          destructive
          success="Категорію видалено"
          onSuccess={close}
        />
      )}
    </>
  );
}
