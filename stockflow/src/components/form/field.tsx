"use client";

import { useId } from "react";
import type * as React from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export interface ControlProps {
  id: string;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
  "aria-required": true | undefined;
}

interface FieldProps {
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: string;
  required?: boolean;
  /** Позначка «необов'язково»: у формах, де більшість полів обов'язкові. */
  optional?: boolean;
  className?: string;
  hideLabel?: boolean;
  children: (control: ControlProps) => React.ReactNode;
}

/** Підпис, пояснення і помилка поля, пов'язані з елементом введення для програм читання з екрана. */
export function Field({ label, hint, error, required, optional, className, hideLabel, children }: FieldProps) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <div data-slot="field" className={cn("grid content-start gap-1.5", className)}>
      <Label htmlFor={id} className={cn("self-end", hideLabel && "sr-only")}>
        {label}
        {optional && <span className="font-normal text-muted-foreground"> (необов&apos;язково)</span>}
      </Label>
      <div className="grid min-w-0 content-start gap-1.5">
        {children({
          id,
          "aria-invalid": error ? true : undefined,
          "aria-describedby": describedBy || undefined,
          "aria-required": required || undefined,
        })}
        {hint && (
          <p id={`${id}-hint`} className="text-xs text-pretty text-muted-foreground">
            {hint}
          </p>
        )}
        {error && (
          <p id={`${id}-error`} role="alert" className="text-xs font-medium text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
