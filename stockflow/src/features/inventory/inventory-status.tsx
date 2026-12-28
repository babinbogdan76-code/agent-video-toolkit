import { CircleCheck, CircleX, type LucideIcon, Timer } from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { INVENTORY_STATUS_LABELS } from "@/lib/labels";

type InventoryStatus = keyof typeof INVENTORY_STATUS_LABELS;

const LOOK: Record<InventoryStatus, { variant: BadgeVariant; icon: LucideIcon }> = {
  IN_PROGRESS: { variant: "info", icon: Timer },
  COMPLETED: { variant: "success", icon: CircleCheck },
  CANCELLED: { variant: "neutral", icon: CircleX },
};

export function InventoryStatusBadge({ status }: { status: InventoryStatus }) {
  const { variant, icon: Icon } = LOOK[status];
  return (
    <Badge variant={variant}>
      <Icon /> {INVENTORY_STATUS_LABELS[status]}
    </Badge>
  );
}

/** Скільки товарів уже пораховано. */
export function CountProgress({ counted, items }: { counted: number; items: number }) {
  const percent = items > 0 ? Math.round((counted / items) * 100) : 0;
  return (
    <div>
      <p className="flex items-baseline justify-between gap-3 text-sm">
        <span>
          Пораховано <b className="font-semibold tabular-nums">{counted}</b> із{" "}
          <span className="tabular-nums">{items}</span>
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">{percent} %</span>
      </p>
      <div
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Пораховано товарів"
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-secondary"
      >
        <span
          className="block h-full rounded-full bg-foreground transition-[width] duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
