"use client";

import { Banknote, CircleAlert, Ellipsis, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { DELETE } from "@/app/api/expenses/[id]/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { Split } from "@/components/layout/split";
import { useSession } from "@/components/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BEFORE, CellText, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExpenseDialog, type ExpenseOptions, ExpensePaymentDialog } from "@/features/expenses/expense-dialog";
import { useAddParam } from "@/hooks/use-add-param";
import { formatDate, formatMoney } from "@/lib/format";
import { PAYMENT_METHOD_LABELS } from "@/lib/labels";
import { cn } from "@/lib/utils";
import type { ExpenseListItem } from "@/server/services/expenses";

type Dialog = { kind: "edit" | "pay" | "delete"; expense: ExpenseListItem };

export function AddExpenseButton({ options, wide }: { options: ExpenseOptions; wide?: boolean }) {
  const [open, setOpen] = useAddParam();
  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        className={wide ? undefined : "max-lg:size-11 max-lg:px-0"}
        aria-label="Додати витрату"
      >
        <Plus /> <span className={wide ? undefined : "max-lg:hidden"}>Додати витрату</span>
      </Button>
      {open && <ExpenseDialog options={options} onClose={() => setOpen(false)} />}
    </>
  );
}

const PaymentState = ({ expense }: { expense: ExpenseListItem }) => {
  if (expense.method) return <span>{PAYMENT_METHOD_LABELS[expense.method]}</span>;
  // Витрати із закупівлі сплачено разом із нею, окремого платежу немає.
  if (expense.purchase_id) return <span>У складі закупівлі</span>;
  return (
    <Badge variant="warning">
      <CircleAlert /> Не оплачено
    </Badge>
  );
};

const Amount = ({ expense }: { expense: ExpenseListItem }) => (
  <>
    {formatMoney(expense.amount, expense.currency)}
    {expense.currency !== "UAH" && (
      <span className="block text-xs font-normal text-muted-foreground">{formatMoney(expense.amount_base)}</span>
    )}
  </>
);

interface ExpenseListProps {
  items: ExpenseListItem[];
  options: ExpenseOptions;
  manage: boolean;
}

export function ExpenseList({ items, options, manage }: ExpenseListProps) {
  const { can } = useSession();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = (): void => setDialog(null);

  const menu = (expense: ExpenseListItem) => {
    if (!manage || expense.purchase_id) return null;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Дії з витратою: ${expense.category_name}, ${formatMoney(expense.amount, expense.currency)}`}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {!expense.method && (
            <DropdownMenuItem onSelect={() => setDialog({ kind: "pay", expense })}>
              <Banknote /> Оплатити
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setDialog({ kind: "edit", expense })}>
            <Pencil /> Змінити
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ kind: "delete", expense })}>
            <Trash2 /> Видалити
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };
  const origin = (expense: ExpenseListItem) =>
    expense.purchase_id &&
    can("purchases.view") && (
      <span className="mt-1 block text-xs">
        <Link
          href={`/purchases/${expense.purchase_id}`}
          prefetch={false}
          className="rounded underline decoration-border underline-offset-4 hover:decoration-foreground"
        >
          Відкрити закупівлю
        </Link>
      </span>
    );

  return (
    <>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card lg:hidden">
        {items.map((expense) => (
          <li key={expense.id} className="flex items-start gap-1 py-3 pr-1.5 pl-4">
            <Split
              className="pr-2.5"
              end={
                <>
                  <p className="font-semibold whitespace-nowrap tabular-nums">
                    <Amount expense={expense} />
                  </p>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    <PaymentState expense={expense} />
                  </div>
                </>
              }
            >
              <p className="font-medium break-words">{expense.category_name}</p>
              {(expense.description || expense.supplier_name) && (
                <p className="mt-0.5 text-xs break-words text-muted-foreground">
                  {[expense.description, expense.supplier_name].filter(Boolean).join(", ")}
                </p>
              )}
              <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                {formatDate(expense.expense_date, "UTC", { short: true })}
              </p>
              {origin(expense)}
            </Split>
            {menu(expense)}
          </li>
        ))}
      </ul>
      <div className="hidden lg:block">
        <Table>
          <TableHeader>
            <tr>
              <TableHead>Дата</TableHead>
              <TableHead>Категорія</TableHead>
              <TableHead className="w-full">Опис</TableHead>
              <TableHead from="medium">Оплата</TableHead>
              <TableHead from="medium">Записано</TableHead>
              <TableHead numeric>Сума</TableHead>
              {manage && (
                <TableHead>
                  <span className="sr-only">Дії</span>
                </TableHead>
              )}
            </tr>
          </TableHeader>
          <TableBody>
            {items.map((expense) => (
              <TableRow key={expense.id}>
                <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                  {formatDate(expense.expense_date, "UTC", { short: true })}
                </TableCell>
                <TableCell className="font-medium">
                  <CellText>{expense.category_name}</CellText>
                </TableCell>
                <TableCell className="min-w-32">
                  {expense.description ?? ""}
                  {expense.supplier_name && (
                    <span className="block text-xs text-muted-foreground">{expense.supplier_name}</span>
                  )}
                  {origin(expense)}
                </TableCell>
                <TableCell from="medium" className="text-muted-foreground">
                  <PaymentState expense={expense} />
                </TableCell>
                <TableCell from="medium" className="text-muted-foreground">
                  <CellText>{expense.user_name}</CellText>
                </TableCell>
                <TableCell numeric className="font-semibold">
                  <Amount expense={expense} />
                  {/* Без власного стовпця стан оплати стоїть під сумою, як на телефоні. */}
                  <span className={cn("mt-0.5 block text-xs font-normal text-muted-foreground", BEFORE.medium)}>
                    <PaymentState expense={expense} />
                  </span>
                </TableCell>
                {manage && <TableCell className="py-0 text-right">{menu(expense)}</TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {dialog?.kind === "edit" && <ExpenseDialog expense={dialog.expense} options={options} onClose={close} />}
      {dialog?.kind === "pay" && (
        <ExpensePaymentDialog expense={dialog.expense} today={options.today} onClose={close} />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmAction<typeof DELETE>
          open
          onOpenChange={(open) => !open && close()}
          method="DELETE"
          url={`/api/expenses/${dialog.expense.id}`}
          title={`Видалити витрату на ${formatMoney(dialog.expense.amount, dialog.expense.currency)}?`}
          description={
            dialog.expense.method
              ? "Витрата зникне зі звітів, а її платіж буде анульовано."
              : "Витрата зникне зі звітів."
          }
          confirmLabel="Видалити"
          destructive
          success="Витрату видалено"
          onSuccess={close}
        />
      )}
    </>
  );
}
