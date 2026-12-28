"use client";

import { Ban, Copy, MoreHorizontal, PackageCheck, PackageX, Pencil, ShoppingBag, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DELETE, PATCH } from "@/app/api/purchases/[id]/route";
import type { POST as CancelRoute } from "@/app/api/purchases/[id]/cancel/route";
import type { POST as CloseRoute } from "@/app/api/purchases/[id]/close/route";
import type { POST as PlaceRoute } from "@/app/api/purchases/[id]/place/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { DateField } from "@/components/form/date-field";
import { FormDialog } from "@/components/form/form-dialog";
import { TextareaField } from "@/components/form/fields";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import type { Currency } from "@/lib/domain/currency";
import { formatMoney } from "@/lib/format";
import type { PurchaseStatus } from "@/lib/labels";
import { purchaseNotesSchema } from "@/lib/schemas/purchases";

interface PurchaseActionsProps {
  purchase: {
    id: string;
    number: string;
    status: PurchaseStatus;
    currency: Currency;
    comment: string | null;
    expectedDate: string;
    paid: boolean;
  };
  shortage: { total: string; extrasLost: string } | null;
}

type Dialog = "cancel" | "delete" | "close" | "notes";

/** Дії з закупівлею залежно від її стану. Головна дія окремою кнопкою, решта в меню. */
export function PurchaseActions({ purchase, shortage }: PurchaseActionsProps) {
  const router = useRouter();
  const { can } = useSession();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const place = useAction<typeof PlaceRoute>("POST", `/api/purchases/${purchase.id}/place`, {
    success: "Закупівлю замовлено",
  });
  const { status } = purchase;
  const manage = can("purchases.manage");
  const editable = manage && (status === "DRAFT" || status === "ORDERED");
  const receivable = can("purchases.receive") && (status === "ORDERED" || status === "PARTIALLY_RECEIVED");
  const close = (): void => setDialog(null);
  const dialogProps = (name: Dialog) => ({
    open: dialog === name,
    onOpenChange: (open: boolean) => setDialog(open ? name : null),
  });

  return (
    <>
      {status === "DRAFT" && manage && (
        <Button pending={place.pending} onClick={() => void place.run()}>
          <ShoppingBag /> Замовити
        </Button>
      )}
      {receivable && (
        <Button asChild>
          <Link href={`/purchases/${purchase.id}/receive`}>
            <PackageCheck /> Отримати
          </Link>
        </Button>
      )}
      {manage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Інші дії">
              <MoreHorizontal className="size-[1.375rem]" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {editable && (
              <DropdownMenuItem asChild>
                <Link href={`/purchases/${purchase.id}/edit`}>
                  <Pencil /> Змінити
                </Link>
              </DropdownMenuItem>
            )}
            {!editable && (
              <DropdownMenuItem onSelect={() => setDialog("notes")}>
                <Pencil /> Коментар і дата
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link href={`/purchases/new?copy=${purchase.id}`}>
                <Copy /> Повторити закупівлю
              </Link>
            </DropdownMenuItem>
            {status === "PARTIALLY_RECEIVED" && (
              <DropdownMenuItem onSelect={() => setDialog("close")}>
                <PackageX /> Завершити без решти
              </DropdownMenuItem>
            )}
            {editable && <DropdownMenuSeparator />}
            {editable && (status === "ORDERED" || purchase.paid) && (
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog("cancel")}>
                <Ban /> Скасувати закупівлю
              </DropdownMenuItem>
            )}
            {status === "DRAFT" && !purchase.paid && (
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
                <Trash2 /> Видалити чернетку
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <ConfirmAction<typeof CancelRoute>
        {...dialogProps("cancel")}
        method="POST"
        url={`/api/purchases/${purchase.id}/cancel`}
        title={`Скасувати закупівлю ${purchase.number}?`}
        description="Товар за нею не надійде на склад. Сплачені кошти стануть переплатою: внесіть повернення, коли постачальник їх віддасть."
        confirmLabel="Скасувати закупівлю"
        cancelLabel="Не скасовувати"
        destructive
        success="Закупівлю скасовано"
      />
      <ConfirmAction<typeof DELETE>
        {...dialogProps("delete")}
        method="DELETE"
        url={`/api/purchases/${purchase.id}`}
        title={`Видалити чернетку ${purchase.number}?`}
        description="Відновити її буде неможливо."
        confirmLabel="Видалити"
        destructive
        success="Чернетку видалено"
        refresh={false}
        onSuccess={() => {
          router.replace("/purchases");
          router.refresh();
        }}
      />
      {shortage && (
        <ConfirmAction<typeof CloseRoute>
          {...dialogProps("close")}
          method="POST"
          url={`/api/purchases/${purchase.id}/close`}
          idempotent
          title="Завершити без решти товару?"
          description={
            <>
              Недоотриманий товар більше не очікуватиметься. Сума до сплати стане{" "}
              {formatMoney(shortage.total, purchase.currency)}.
              {shortage.extrasLost !== "0" &&
                ` Доставка й комісії, що припадали на недоотримане (${formatMoney(shortage.extrasLost)}), стануть витратою.`}
            </>
          }
          confirmLabel="Завершити"
          success="Закупівлю завершено"
        />
      )}
      {dialog === "notes" && <NotesDialog purchase={purchase} onClose={close} />}
    </>
  );
}

function NotesDialog({ purchase, onClose }: { purchase: PurchaseActionsProps["purchase"]; onClose: () => void }) {
  const form = useSchemaForm(purchaseNotesSchema, {
    comment: purchase.comment ?? "",
    expectedDate: purchase.expectedDate,
  });
  const action = useAction<typeof PATCH>("PATCH", `/api/purchases/${purchase.id}`, {
    success: "Збережено",
    onSuccess: onClose,
    onProblem: (error) => applyFieldErrors(form, error),
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Коментар і дата доставки"
      description="Ціни та кількість після отримання змінити не можна: вони вже стали собівартістю."
      form={form}
      action={action}
      submitLabel="Зберегти"
      onSubmit={(values) => void action.run(values)}
    >
      <DateField form={form} name="expectedDate" label="Очікувана доставка" optional />
      <TextareaField form={form} name="comment" label="Коментар" optional rows={4} />
    </FormDialog>
  );
}
