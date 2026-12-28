import { CircleSlash, TriangleAlert } from "lucide-react";
import { type Numeric, dec } from "@/lib/decimal";
import { formatQuantity } from "@/lib/format";
import type { Unit } from "@/lib/units";
import { cn } from "@/lib/utils";

interface StockLevelProps {
  quantity: Numeric;
  unit: Unit;
  low?: boolean;
  className?: string;
}

/** Залишок. Малий і нульовий відрізняються значком і словом, а не лише кольором. */
export function StockLevel({ quantity, unit, low, className }: StockLevelProps) {
  const amount = dec(quantity);
  if (amount.lessThanOrEqualTo(0)) {
    return (
      <span className={cn("inline-flex items-center gap-1 font-medium whitespace-nowrap text-destructive", className)}>
        <CircleSlash aria-hidden className="size-3.5 shrink-0" />
        {amount.isZero() ? "немає" : formatQuantity(amount, unit)}
      </span>
    );
  }
  if (low) {
    return (
      <span className={cn("inline-flex items-center gap-1 font-medium whitespace-nowrap text-warning", className)}>
        <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
        {formatQuantity(amount, unit)}
        <span className="sr-only">, закінчується</span>
      </span>
    );
  }
  return <span className={cn("whitespace-nowrap tabular-nums", className)}>{formatQuantity(amount, unit)}</span>;
}
