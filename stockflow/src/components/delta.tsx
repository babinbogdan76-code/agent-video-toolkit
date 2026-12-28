import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import type { Numeric } from "@/lib/decimal";
import { dec } from "@/lib/decimal";
import { change } from "@/lib/domain/finance";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

interface DeltaProps {
  current: Numeric;
  previous: Numeric;
  /** Що є добрим знаком: зростання (виручка) чи спадання (витрати). */
  good?: "up" | "down";
  className?: string;
}

/** Зміна до попереднього періоду. Напрям показує стрілка, а не лише колір. */
export function Delta({ current, previous, good = "up", className }: DeltaProps) {
  const difference = dec(current).minus(dec(previous));
  const percent = change(current, previous);
  if (percent === null) {
    return <span className={cn("text-xs text-muted-foreground", className)}>{difference.isZero() ? "без змін" : "раніше було 0"}</span>;
  }
  const direction = difference.isZero() ? 0 : difference.isPositive() ? 1 : -1;
  const Icon = direction === 0 ? Minus : direction > 0 ? ArrowUp : ArrowDown;
  const positive = direction !== 0 && direction > 0 === (good === "up");
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium whitespace-nowrap tabular-nums",
        direction === 0 ? "text-muted-foreground" : positive ? "text-success" : "text-destructive",
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5" strokeWidth={2.5} />
      <span className="sr-only">{direction === 0 ? "Без змін" : direction > 0 ? "Більше на" : "Менше на"} </span>
      {formatPercent(percent.abs())}
    </span>
  );
}
