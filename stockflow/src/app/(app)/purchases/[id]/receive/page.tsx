import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page";
import { ReceiveForm } from "@/features/purchases/receive-form";
import { dec } from "@/lib/decimal";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { orNotFound } from "@/server/page";
import { listWarehouses } from "@/server/repositories/stock";
import { getPurchase } from "@/server/services/purchases";

export const metadata: Metadata = { title: "Отримання товару" };

export default async function ReceivePage({ params }: PageProps<"/purchases/[id]/receive">) {
  const ctx = await requirePage("purchases.receive");
  const { id } = await params;
  const { purchase, warehouses } = await orNotFound(id, () =>
    withTenant(ctx.tenantId, async (tx) => ({
      purchase: await getPurchase(tx, ctx, id),
      warehouses: await listWarehouses(tx),
    })),
  );
  if (purchase.status !== "ORDERED" && purchase.status !== "PARTIALLY_RECEIVED") redirect(`/purchases/${id}`);
  // Склад із замовлення могли тим часом перенести в архів.
  const warehouseId =
    warehouses.find((warehouse) => warehouse.id === purchase.warehouseId)?.id ??
    warehouses.find((warehouse) => warehouse.isDefault)?.id ??
    "";

  return (
    <>
      <PageHeader title={`Отримання ${purchase.number}`} back={{ href: `/purchases/${id}`, label: purchase.number }} />
      <ReceiveForm
        purchase={{ id, number: purchase.number, warehouseId }}
        warehouses={warehouses}
        items={purchase.items
          .filter((item) => dec(item.remaining).greaterThan(0))
          .map((item) => ({
            id: item.id,
            variantId: item.variantId,
            name: item.name,
            label: item.label,
            sku: item.variant.sku,
            barcode: item.variant.barcode,
            unit: item.variant.product.unit,
            thumbId: item.thumbId,
            ordered: item.quantity,
            received: item.receivedQuantity,
            remaining: item.remaining,
          }))}
      />
    </>
  );
}
