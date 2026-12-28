import { Row } from "@/components/layout/page";
import { PurchaseStatusBadge } from "@/features/purchases/purchase-status";
import { dec } from "@/lib/decimal";
import { formatDate, formatMoney } from "@/lib/format";
import type { listPurchases } from "@/server/repositories/purchases";

export type PurchaseListItem = Awaited<ReturnType<typeof listPurchases>>["items"][number];

export function PurchaseRow({ purchase, showSupplier = true }: { purchase: PurchaseListItem; showSupplier?: boolean }) {
  const outstanding = dec(purchase.outstanding);
  const active = purchase.status !== "DRAFT" && purchase.status !== "CANCELLED";
  return (
    <Row
      href={`/purchases/${purchase.id}`}
      title={showSupplier ? purchase.supplier_name : purchase.number}
      subtitle={
        <>
          <span className="mb-1.5 block">
            {[showSupplier && purchase.number, formatDate(purchase.order_date)].filter(Boolean).join(", ")}
          </span>
          <PurchaseStatusBadge status={purchase.status} />
        </>
      }
      value={formatMoney(purchase.total, purchase.currency)}
      detail={
        active &&
        (outstanding.greaterThan(0) ? (
          <span className="font-medium text-warning">
            не оплачено <br className="sm:hidden" />
            {formatMoney(outstanding, purchase.currency)}
          </span>
        ) : (
          "оплачено"
        ))
      }
    />
  );
}
