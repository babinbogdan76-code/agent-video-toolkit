import { ArrowDown, ArrowUp } from "lucide-react";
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
  if (percent === null || difference.isZero()) {
    return (
      <span className={cn("block text-xs whitespace-nowrap text-muted-foreground", className)}>
        {difference.isZero() ? "без змін" : "було 0"}
      </span>
    );
  }
  const up = difference.isPositive();
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium whitespace-nowrap tabular-nums",
        up === (good === "up") ? "text-success" : "text-destructive",
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5" strokeWidth={2.5} />
      <span className="sr-only">{up ? "Більше на" : "Менше на"} </span>
      {formatPercent(percent.abs())}
    </span>
  );
}
