"use client";

import { ToggleGroup } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

interface SegmentedProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly { value: T; label: React.ReactNode; icon?: React.ReactNode; disabled?: boolean }[];
  label: string;
  className?: string;
}

/** Перемикач між кількома режимами в один рядок. Завжди вибрано рівно один. */
export function Segmented<T extends string>({ value, onValueChange, options, label, className }: SegmentedProps<T>) {
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(next) => next && onValueChange(next as T)}
      aria-label={label}
      className={cn("flex w-full gap-1 rounded-xl bg-muted p-1", className)}
    >
      {options.map((option) => (
        <ToggleGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className="flex h-10 min-w-0 flex-auto items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-45 data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:ring-1 data-[state=on]:ring-border max-[359px]:px-1 lg:h-9 dark:data-[state=on]:bg-background [&_svg]:size-4 [&_svg]:shrink-0 max-[359px]:[&_svg]:hidden"
        >
          {option.icon}
          <span className="truncate">{option.label}</span>
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
