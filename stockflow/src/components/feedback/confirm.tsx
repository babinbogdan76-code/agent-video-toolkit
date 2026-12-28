"use client";

import type * as React from "react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { type ActionOptions, useAction } from "@/hooks/use-action";
import type { ApiMethod } from "@/lib/api";
import type { ApiBody } from "@/server/api/route";

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  pending?: boolean;
  onConfirm: () => void;
  trigger?: React.ReactNode;
  children?: React.ReactNode;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Скасувати",
  destructive,
  pending,
  onConfirm,
  trigger,
  children,
}: ConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => (next || !pending) && onOpenChange(next)}>
      {trigger && <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>}
      <AlertDialogContent {...(description ? {} : { "aria-describedby": undefined })}>
        <div className="grid gap-1.5">
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description && (
            <AlertDialogDescription asChild>
              <div>{description}</div>
            </AlertDialogDescription>
          )}
        </div>
        {children}
        {/* Довгі назви не вміщаються поруч: тоді головна дія стає над скасуванням. */}
        <div className="flex flex-wrap-reverse gap-2 *:flex-1 sm:justify-end sm:*:flex-none">
          <AlertDialogCancel asChild>
            <Button variant="secondary" disabled={pending}>
              {cancelLabel}
            </Button>
          </AlertDialogCancel>
          {/* Вікно зникає не миттєво: дотик до того, що вже закривається, нічого не підтверджує. */}
          <Button
            variant={destructive ? "destructive" : "default"}
            pending={pending}
            onClick={() => open && onConfirm()}
          >
            {confirmLabel}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

interface ConfirmActionProps<H>
  extends
    Omit<ConfirmDialogProps, "open" | "onOpenChange" | "pending" | "onConfirm">,
    Pick<ActionOptions<H>, "success" | "onSuccess" | "leave" | "refresh" | "idempotent"> {
  method: ApiMethod;
  url: string;
  body?: ApiBody<H>;
  /** Для виклику з меню: стан відкриття тримає батьківський компонент. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Дія, яку треба підтвердити. Вікно закривається після відповіді сервера. */
export function ConfirmAction<H>({
  method,
  url,
  body,
  success,
  onSuccess,
  leave,
  refresh,
  idempotent,
  open,
  onOpenChange,
  ...dialog
}: ConfirmActionProps<H>) {
  const [internal, setInternal] = useState(false);
  const setOpen = onOpenChange ?? setInternal;
  const action = useAction<H>(method, url, {
    success,
    leave,
    refresh,
    idempotent,
    onSuccess: (result) => {
      setOpen(false);
      return onSuccess?.(result);
    },
    onProblem: () => {
      setOpen(false);
      return false;
    },
  });
  return (
    <ConfirmDialog
      {...dialog}
      open={open ?? internal}
      onOpenChange={setOpen}
      pending={action.pending}
      confirmLabel={action.unconfirmed ? "Перевірити й повторити" : dialog.confirmLabel}
      onConfirm={() => void (action.unconfirmed ? action.confirm() : action.run(body))}
    />
  );
}
