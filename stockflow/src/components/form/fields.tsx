"use client";

import { Eye, EyeOff } from "lucide-react";
import type * as React from "react";
import { useState } from "react";
import {
  Controller,
  type FieldError,
  type FieldPath,
  type FieldValues,
  type UseFormReturn,
  get,
} from "react-hook-form";
import { Field } from "@/components/form/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { selectOnFocus } from "@/lib/select-on-focus";
import { cn } from "@/lib/utils";

/** Поля прив'язані до форми. Власний onChange замінює стандартний, тоді значення треба записати самому. */
interface BoundProps<V extends FieldValues, T> {
  form: UseFormReturn<V, unknown, T>;
  name: FieldPath<V>;
  label: React.ReactNode;
  hint?: React.ReactNode;
  required?: boolean;
  optional?: boolean;
  hideLabel?: boolean;
  className?: string;
}

const errorOf = <V extends FieldValues, T>(
  form: UseFormReturn<V, unknown, T>,
  name: FieldPath<V>,
): string | undefined => (get(form.formState.errors, name) as FieldError | undefined)?.message;

type InputProps = Omit<React.ComponentProps<"input">, "form" | "name" | "className">;

export function TextField<V extends FieldValues, T>({
  form,
  name,
  label,
  hint,
  required,
  optional,
  hideLabel,
  className,
  ...input
}: BoundProps<V, T> & InputProps) {
  return (
    <Field
      label={label}
      hint={hint}
      required={required}
      optional={optional}
      hideLabel={hideLabel}
      error={errorOf(form, name)}
      className={className}
    >
      {(control) => <Input {...control} {...form.register(name)} {...input} />}
    </Field>
  );
}

/** Число з комою або крапкою. Одиниця чи валюта показана в полі праворуч. */
export function NumberField<V extends FieldValues, T>({
  form,
  name,
  label,
  hint,
  required,
  optional,
  hideLabel,
  className,
  suffix,
  ...input
}: BoundProps<V, T> & InputProps & { suffix?: string }) {
  return (
    <Field
      label={label}
      hint={hint}
      required={required}
      optional={optional}
      hideLabel={hideLabel}
      error={errorOf(form, name)}
      className={className}
    >
      {(control) => <NumberInput suffix={suffix} {...control} {...form.register(name)} {...input} />}
    </Field>
  );
}

export function NumberInput({
  suffix,
  className,
  onFocus,
  ...props
}: React.ComponentProps<"input"> & { suffix?: string }) {
  return (
    <span className="relative block">
      <Input
        inputMode="decimal"
        autoComplete="off"
        className={cn("tabular-nums", className)}
        // Позначка займає рівно своє місце: для «₴» менше, ніж для «компл.», решта поля лишається числу.
        style={suffix ? { paddingRight: `calc(${(suffix.length * 0.8 + 0.3).toFixed(1)}ch + 1.125rem)` } : undefined}
        onFocus={(event) => {
          selectOnFocus(event);
          onFocus?.(event);
        }}
        {...props}
      />
      {suffix && (
        <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-sm text-muted-foreground">
          {suffix}
        </span>
      )}
    </span>
  );
}

export function PasswordField<V extends FieldValues, T>({
  form,
  name,
  label,
  hint,
  className,
  ...input
}: BoundProps<V, T> & InputProps) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <Field label={label} hint={hint} required error={errorOf(form, name)} className={className}>
      {(control) => (
        <span className="relative block">
          <Input
            {...control}
            {...input}
            type={visible ? "text" : "password"}
            className="pr-12"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            {...form.register(name)}
          />
          <button
            type="button"
            onClick={() => setVisible(!visible)}
            aria-label={visible ? "Приховати пароль" : "Показати пароль"}
            aria-pressed={visible}
            className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-xl text-muted-foreground hover:text-foreground"
          >
            <Icon className="size-5" />
          </button>
        </span>
      )}
    </Field>
  );
}

export function TextareaField<V extends FieldValues, T>({
  form,
  name,
  label,
  hint,
  required,
  optional,
  hideLabel,
  className,
  ...input
}: BoundProps<V, T> & Omit<React.ComponentProps<"textarea">, "form" | "name" | "className">) {
  return (
    <Field
      label={label}
      hint={hint}
      required={required}
      optional={optional}
      hideLabel={hideLabel}
      error={errorOf(form, name)}
      className={className}
    >
      {(control) => <Textarea {...control} {...form.register(name)} {...input} />}
    </Field>
  );
}

export function SelectField<V extends FieldValues, T>({
  form,
  name,
  label,
  hint,
  required,
  optional,
  hideLabel,
  className,
  children,
  ...input
}: BoundProps<V, T> & Omit<React.ComponentProps<"select">, "form" | "name" | "className">) {
  return (
    <Field
      label={label}
      hint={hint}
      required={required}
      optional={optional}
      hideLabel={hideLabel}
      error={errorOf(form, name)}
      className={className}
    >
      {(control) => (
        <Select {...control} {...form.register(name)} {...input}>
          {children}
        </Select>
      )}
    </Field>
  );
}

/** Рядок із перемикачем: підпис і пояснення ліворуч, стан праворуч. */
export function SwitchRow({
  label,
  hint,
  checked,
  onCheckedChange,
  disabled,
  className,
}: {
  label: string;
  hint?: React.ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label
      className={cn("flex min-h-12 items-center justify-between gap-4 py-2.5", disabled && "opacity-60", className)}
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-pretty text-muted-foreground">{hint}</span>}
      </span>
      <Switch checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} aria-label={label} />
    </label>
  );
}

export function SwitchField<V extends FieldValues, T>({
  form,
  name,
  label,
  hint,
  className,
}: Omit<BoundProps<V, T>, "label"> & { label: string }) {
  return (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <SwitchRow
          label={label}
          hint={hint}
          checked={Boolean(field.value)}
          onCheckedChange={field.onChange}
          className={className}
        />
      )}
    />
  );
}
