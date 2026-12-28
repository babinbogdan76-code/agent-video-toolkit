"use client";

import { Archive, ArchiveRestore, Copy, Ellipsis, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { POST as DuplicateRoute } from "@/app/api/products/[id]/duplicate/route";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BulkDialog } from "@/features/products/product-list";
import { useAction } from "@/hooks/use-action";

/** Меню картки товару. Архів і видалення йдуть тим самим шляхом, що й масові дії. */
export function ProductActions({ id, archived }: { id: string; archived: boolean }) {
  const router = useRouter();
  const { can } = useSession();
  const [dialog, setDialog] = useState<"archive" | "restore" | "delete" | null>(null);
  const duplicate = useAction<typeof DuplicateRoute>("POST", `/api/products/${id}/duplicate`, {
    idempotent: true,
    refresh: false,
    success: "Копію створено: перевірте назву та ціни",
    onSuccess: (created) => router.push(`/products/${created.id}/edit`),
  });
  if (!can("products.manage")) return null;
  return (
    <>
      {!archived && (
        <Button asChild variant="secondary" className="max-lg:hidden">
          <Link href={`/products/${id}/edit`}>
            <Pencil /> Змінити
          </Link>
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Дії з товаром" pending={duplicate.pending}>
            <Ellipsis className="size-6" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {!archived && (
            <DropdownMenuItem asChild className="lg:hidden">
              <Link href={`/products/${id}/edit`}>
                <Pencil /> Змінити
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void duplicate.run()}>
            <Copy /> Створити копію
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog(archived ? "restore" : "archive")}>
            {archived ? <ArchiveRestore /> : <Archive />} {archived ? "Повернути з архіву" : "Перенести в архів"}
          </DropdownMenuItem>
          {can("products.delete") && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
                <Trash2 /> Видалити
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog && (
        <BulkDialog
          kind={dialog}
          ids={[id]}
          categories={[]}
          suppliers={[]}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            if (dialog === "delete") router.push("/products");
          }}
        />
      )}
    </>
  );
}
