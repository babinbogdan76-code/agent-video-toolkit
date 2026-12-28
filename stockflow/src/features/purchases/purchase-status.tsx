import { CircleCheck, CircleDashed, CircleX, Clock3, type LucideIcon, PackageOpen } from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { PURCHASE_STATUS_LABELS, type PurchaseStatus } from "@/lib/labels";

const LOOK: Record<PurchaseStatus, { variant: BadgeVariant; icon: LucideIcon }> = {
  DRAFT: { variant: "outline", icon: CircleDashed },
  ORDERED: { variant: "info", icon: Clock3 },
  PARTIALLY_RECEIVED: { variant: "warning", icon: PackageOpen },
  RECEIVED: { variant: "success", icon: CircleCheck },
  CANCELLED: { variant: "neutral", icon: CircleX },
};

export function PurchaseStatusBadge({ status }: { status: PurchaseStatus }) {
  const { variant, icon: Icon } = LOOK[status];
  return (
    <Badge variant={variant}>
      <Icon /> {PURCHASE_STATUS_LABELS[status]}
    </Badge>
  );
}
