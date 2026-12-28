import { dec } from "@/lib/decimal";
import { formatQuantity } from "@/lib/format";
import type { Unit } from "@/lib/units";
import { cn } from "@/lib/utils";

/** Різниця словами, а не лише кольором і знаком. */
export function Difference({
  expected,
  counted,
  unit,
  className,
}: {
  expected: string;
  counted: string | null;
  unit: Unit;
  className?: string;
}) {
  if (counted === null) return null;
  const difference = dec(counted).minus(dec(expected));
  const [text, tone] = difference.isZero()
    ? ["збігається", "text-success"]
    : difference.isNegative()
      ? [`нестача ${formatQuantity(difference.abs(), unit)}`, "text-destructive"]
      : [`надлишок ${formatQuantity(difference, unit)}`, "text-warning"];
  return <span className={cn("text-xs font-medium whitespace-nowrap", tone, className)}>{text}</span>;
}
