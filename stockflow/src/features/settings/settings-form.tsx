"use client";

import type { FieldValues } from "react-hook-form";
import type { z } from "zod";
import { SubmitBar } from "@/components/form/submit-bar";
import { Stack } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import type { Action } from "@/hooks/use-action";
import { type SchemaForm, useUnsavedGuard } from "@/hooks/use-schema-form";

interface SettingsFormProps<S extends z.ZodType<unknown, FieldValues>, H> {
  form: SchemaForm<S>;
  action: Action<H>;
  onSubmit: (values: z.output<S>) => void;
  submitLabel?: string;
  children: React.ReactNode;
}

/** Форма налаштувань: кнопка активна, лише коли є що зберігати. */
export function SettingsForm<S extends z.ZodType<unknown, FieldValues>, H>({
  form,
  action,
  onSubmit,
  submitLabel = "Зберегти",
  children,
}: SettingsFormProps<S, H>) {
  const { isDirty } = form.formState;
  useUnsavedGuard(isDirty);
  return (
    <form noValidate onSubmit={(event) => void form.handleSubmit(onSubmit)(event)} className="lg:max-w-2xl">
      <Stack>{children}</Stack>
      <SubmitBar>
        <Button type="submit" pending={action.pending} disabled={!isDirty}>
          {submitLabel}
        </Button>
      </SubmitBar>
    </form>
  );
}
