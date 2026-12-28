import { CircleCheck, type LucideIcon, Undo2 } from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { PAYMENT_METHOD_LABELS, type PaymentMethod, SALE_STATUS_LABELS, type SaleStatus } from "@/lib/labels";

const LOOK: Record<SaleStatus, { variant: BadgeVariant; icon: LucideIcon }> = {
  COMPLETED: { variant: "success", icon: CircleCheck },
  PARTIALLY_RETURNED: { variant: "warning", icon: Undo2 },
  RETURNED: { variant: "neutral", icon: Undo2 },
};

export function SaleStatusBadge({ status }: { status: SaleStatus }) {
  const { variant, icon: Icon } = LOOK[status];
  return (
    <Badge variant={variant}>
      <Icon /> {SALE_STATUS_LABELS[status]}
    </Badge>
  );
}

/** Як оплачено чек. Залік обміну не є грошима, тому показується лише тоді, коли інших оплат немає. */
export function methodsLabel(methods: readonly string[] | null): string {
  const money = (methods ?? []).filter((method) => method !== "EXCHANGE");
  if (money.length > 1) return "Змішана";
  return PAYMENT_METHOD_LABELS[(money[0] ?? methods?.[0]) as PaymentMethod] ?? "Без оплати";
}
