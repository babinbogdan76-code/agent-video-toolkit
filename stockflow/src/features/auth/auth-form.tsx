"use client";

import type * as React from "react";
import { useState } from "react";
import type { FieldValues } from "react-hook-form";
import type { z } from "zod";
import { Notice } from "@/components/feedback/notice";
import { Button } from "@/components/ui/button";
import { type SchemaForm, applyFieldErrors } from "@/hooks/use-schema-form";
import { ApiError, api, messageOf } from "@/lib/api";
import type { ApiBody, ApiResult } from "@/server/api/route";

interface AuthFormProps<S extends z.ZodType<unknown, FieldValues>, H> {
  form: SchemaForm<S>;
  url: string;
  submitLabel: string;
  /** Тіло запиту, якщо воно ширше за поля форми (наприклад, із токеном посилання). */
  body?: (values: z.output<S>) => ApiBody<H>;
  onSuccess: (result: ApiResult<H>) => void;
  children: React.ReactNode;
}

/** Форма входу, реєстрації та відновлення. Помилку показує над кнопкою, а не спливаючим повідомленням. */
export function AuthForm<S extends z.ZodType<unknown, FieldValues>, H>({
  form,
  url,
  submitLabel,
  body,
  onSuccess,
  children,
}: AuthFormProps<S, H>) {
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = form.handleSubmit(async (values) => {
    if (pending) return;
    setProblem(null);
    setPending(true);
    try {
      onSuccess(await api<H>("POST", url, { body: body ? body(values) : (values as ApiBody<H>) }));
    } catch (error) {
      setPending(false);
      const shown =
        error instanceof ApiError &&
        Object.keys(error.fields).some((name) => name in form.getValues()) &&
        applyFieldErrors(form, error);
      if (!shown) setProblem(messageOf(error));
    }
  });

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="grid gap-4">
      {children}
      {problem && <Notice kind="danger">{problem}</Notice>}
      <Button type="submit" size="lg" pending={pending} className="mt-1 w-full">
        {submitLabel}
      </Button>
    </form>
  );
}
