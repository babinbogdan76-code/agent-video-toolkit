"use client";

import { useId } from "react";
import type * as React from "react";
import type { FieldValues } from "react-hook-form";
import type { z } from "zod";
import { ResponsiveDialog } from "@/components/feedback/responsive-dialog";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { ActionProgress } from "@/components/form/action-progress";
import { Button } from "@/components/ui/button";
import type { Action } from "@/hooks/use-action";
import type { SchemaForm } from "@/hooks/use-schema-form";

interface FormDialogProps<S extends z.ZodType<unknown, FieldValues>, H> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  form: SchemaForm<S>;
  action: Action<H>;
  onSubmit: (values: z.output<S>) => void;
  submitLabel: string;
  /** Що саме зберігається, для повідомлення про обрив зв'язку. */
  what?: string;
  /** Головне вже збережено, а дія ще триває: чого чекаємо. Вікно тоді можна закрити. */
  progress?: string | null;
  submitVariant?: React.ComponentProps<typeof Button>["variant"];
  footer?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/** Форма в нижній панелі або вікні. Незбережені зміни не зникають від випадкового дотику повз неї. */
export function FormDialog<S extends z.ZodType<unknown, FieldValues>, H>({
  open,
  onOpenChange,
  title,
  description,
  form,
  action,
  onSubmit,
  submitLabel,
  what = "зміни",
  progress,
  submitVariant,
  footer,
  className,
  children,
}: FormDialogProps<S, H>) {
  const id = useId();
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(next) => (progress || !action.pending) && onOpenChange(next)}
      title={title}
      description={description}
      persistent={form.formState.isDirty || action.unconfirmed}
      className={className}
      footer={
        <>
          {footer}
          <Button
            type="submit"
            form={id}
            variant={submitVariant}
            pending={action.pending}
            disabled={action.unconfirmed}
          >
            {submitLabel}
          </Button>
          {progress && <ActionProgress>{progress}</ActionProgress>}
        </>
      }
    >
      <form
        id={id}
        noValidate
        className="grid gap-4"
        onSubmit={(event) => {
          // Діалог може стояти всередині іншої форми: подія не повинна дійти до неї.
          event.stopPropagation();
          void form.handleSubmit(onSubmit)(event);
        }}
      >
        <Unconfirmed action={action} what={what} />
        {children}
      </form>
    </ResponsiveDialog>
  );
}
