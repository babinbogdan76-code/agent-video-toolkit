"use client";

import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { useEarlyInput } from "@/hooks/use-early-input";
import { type Dec, dec } from "@/lib/decimal";
import { cleanNumber } from "@/lib/schemas/common";
import { selectOnFocus } from "@/lib/select-on-focus";
import { cn } from "@/lib/utils";

interface QuantityStepperProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  /** Дробова кількість: кілограми, літри, метри. */
  fractional?: boolean;
  min?: string;
  max?: string;
  invalid?: boolean;
  className?: string;
  disabled?: boolean;
  /** Число передається під час набору. Вимкніть, якщо кожна зміна одразу записується на сервер. */
  live?: boolean;
}

const isNumber = (value: string): boolean => /^\d+(\.\d*)?$/.test(value);

/** Кількість: кнопки для кроку в одиницю і поле для будь-якого числа. */
export function QuantityStepper({
  value,
  onChange,
  label,
  fractional,
  min = "0",
  max,
  invalid,
  className,
  disabled,
  live = true,
}: QuantityStepperProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const field = useEarlyInput<HTMLInputElement>(undefined, value);
  const current = isNumber(value) ? dec(value) : dec(0);

  const parse = (text: string): Dec | null => {
    const cleaned = cleanNumber(text);
    return isNumber(cleaned) ? dec(cleaned).toDecimalPlaces(fractional ? 3 : 0) : null;
  };
  /** Сума й різниця видні одразу. Нуль чекає кінця набору: він може бути початком числа «0,5». */
  const type = (text: string): void => {
    setDraft(text);
    const number = parse(text);
    if (live && number?.greaterThan(0) && number.greaterThanOrEqualTo(min)) onChange(number.toFixed());
  };
  const commit = (text: string): void => {
    const number = parse(text);
    setDraft(null);
    if (number) onChange((number.lessThan(min) ? dec(min) : number).toFixed());
  };
  const step = (delta: 1 | -1): void => {
    const next = current.plus(delta);
    onChange((next.lessThan(min) ? dec(min) : next).toFixed());
  };
  const shown = draft ?? value.replace(".", ",");
  const button =
    "grid size-11 shrink-0 place-items-center rounded-lg transition-colors hover:bg-accent active:bg-secondary disabled:opacity-35 lg:size-9";

  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex h-11 w-fit max-w-full min-w-0 items-center rounded-xl border border-input bg-card lg:h-9",
        invalid && "border-destructive",
        className,
      )}
    >
      <button
        type="button"
        className={button}
        aria-label="Зменшити"
        disabled={disabled || current.lessThanOrEqualTo(min)}
        onClick={() => step(-1)}
      >
        <Minus className="size-4" />
      </button>
      <input
        ref={field}
        type="text"
        inputMode={fractional ? "decimal" : "numeric"}
        autoComplete="off"
        aria-label={label}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        value={shown}
        // Поле росте разом із числом: обрізане «150000» читалося б як «15000».
        style={{ width: `max(3rem, ${shown.length + 1}ch)` }}
        onFocus={(event) => {
          setDraft(event.currentTarget.value);
          selectOnFocus(event);
        }}
        onChange={(event) => type(event.target.value)}
        onBlur={(event) => commit(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        className="h-full min-w-0 flex-1 bg-transparent text-center text-base font-semibold tabular-nums outline-none lg:text-sm"
      />
      <button
        type="button"
        className={button}
        aria-label="Збільшити"
        disabled={disabled || (max !== undefined && current.greaterThanOrEqualTo(max))}
        onClick={() => step(1)}
      >
        <Plus className="size-4" />
      </button>
    </div>
  );
}
