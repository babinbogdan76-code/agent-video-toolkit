"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useCallback, useEffect } from "react";
import { type DefaultValues, type FieldValues, type Path, type UseFormReturn, useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import type { ApiError } from "@/lib/api";

export type SchemaForm<S extends z.ZodType<unknown, FieldValues>> = UseFormReturn<z.input<S>, unknown, z.output<S>>;

/** Форма, яку перевіряє та сама схема, що й сервер. */
export function useSchemaForm<S extends z.ZodType<unknown, FieldValues>>(
  schema: S,
  defaultValues: DefaultValues<z.input<S>>,
): SchemaForm<S> {
  return useForm<z.input<S>, unknown, z.output<S>>({
    resolver: zodResolver(schema),
    defaultValues,
    shouldFocusError: true,
  });
}

/** Показує помилки сервера біля полів. Повертає true, якщо загальне повідомлення вже не потрібне. */
export function applyFieldErrors<V extends FieldValues, T>(
  form: UseFormReturn<V, unknown, T>,
  error: ApiError,
): boolean {
  const fields = Object.entries(error.fields);
  if (fields.length === 0) return false;
  for (const [name, message] of fields) form.setError(name as Path<V>, { type: "server", message });
  form.setFocus(fields[0]![0] as Path<V>);
  toast.error(error.message);
  return true;
}

/** Попереджає про закриття вкладки або оновлення сторінки з незбереженою формою. */
export function useUnsavedGuard(active: boolean): void {
  const warn = useCallback((event: BeforeUnloadEvent) => event.preventDefault(), []);
  useEffect(() => {
    if (!active) return;
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active, warn]);
}
