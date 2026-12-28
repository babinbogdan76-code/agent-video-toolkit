"use client";

import { X } from "lucide-react";
import { NumberInput } from "@/components/form/fields";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import type { DiscountDraft } from "@/features/sales/cart";
import { limitScale } from "@/lib/schemas/common";
import { cn } from "@/lib/utils";

interface DiscountEditorProps {
  value: NonNullable<DiscountDraft>;
  onChange: (value: DiscountDraft) => void;
  label: string;
  autoFocus?: boolean;
  className?: string;
}

/** Знижка у відсотках або гривнях. Відкривається прямо в рядку, без окремого вікна. */
export function DiscountEditor({ value, onChange, label, autoFocus, className }: DiscountEditorProps) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <Segmented
        label="Вид знижки"
        value={value.type}
        options={[
          { value: "PERCENT", label: "%" },
          { value: "AMOUNT", label: "₴" },
        ]}
        onValueChange={(type) => onChange({ ...value, type })}
        className="w-24 shrink-0 [&_button]:h-9 lg:[&_button]:h-8"
      />
      <NumberInput
        aria-label={label}
        value={value.value}
        autoFocus={autoFocus}
        placeholder="0"
        suffix={value.type === "PERCENT" ? "%" : "₴"}
        maxLength={12}
        onChange={(event) => onChange({ ...value, value: limitScale(event.target.value) })}
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label="Прибрати знижку"
        onClick={() => onChange(null)}
        className="-mr-3 text-muted-foreground lg:-mr-2"
      >
        <X />
      </Button>
    </div>
  );
}
