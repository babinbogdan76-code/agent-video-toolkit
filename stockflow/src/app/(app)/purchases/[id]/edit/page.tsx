import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page";
import { PurchaseForm } from "@/features/purchases/purchase-form";
import { inputNumber } from "@/lib/format";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { orNotFound } from "@/server/page";
import { catalogByIds } from "@/server/repositories/catalog";
import { listWarehouses } from "@/server/repositories/stock";
import { getPurchase } from "@/server/services/purchases";
import { loadRates } from "@/server/services/rates";
import { supplierOptions } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Зміна закупівлі" };

const day = (value: string | Date | null): string => (value ? new Date(value).toISOString().slice(0, 10) : "");

export default async function EditPurchasePage({ params }: PageProps<"/purchases/[id]/edit">) {
  const ctx = await requirePage("purchases.manage");
  const { id } = await params;
  const { purchase, suppliers, warehouses, rates, items } = await orNotFound(id, () =>
    withTenant(ctx.tenantId, async (tx) => {
      const found = await getPurchase(tx, ctx, id);
      return {
        purchase: found,
        suppliers: await supplierOptions(tx),
        warehouses: await listWarehouses(tx),
        rates: await loadRates(tx, ctx),
        items: await catalogByIds(
          tx,
          ctx,
          found.items.map((item) => item.variantId),
          null,
          true,
        ),
      };
    }),
  );
  // Після першого отримання ціни вже стали собівартістю, тому форми редагування для таких закупівель немає.
  if (purchase.status !== "DRAFT" && purchase.status !== "ORDERED") redirect(`/purchases/${id}`);
  const supplierList = suppliers.some((supplier) => supplier.id === purchase.supplierId)
    ? suppliers
    : [...suppliers, { id: purchase.supplierId, name: purchase.supplier.name, currency: purchase.currency }];

  return (
    <>
      <PageHeader title={`Закупівля ${purchase.number}`} back={{ href: `/purchases/${id}`, label: purchase.number }} />
      <PurchaseForm
        purchase={{ id, number: purchase.number, status: purchase.status }}
        suppliers={supplierList}
        warehouses={warehouses}
        rates={rates}
        items={items}
        initial={{
          supplierId: purchase.supplierId,
          warehouseId: purchase.warehouseId,
          orderDate: day(purchase.orderDate),
          expectedDate: day(purchase.expectedDate),
          currency: purchase.currency,
          exchangeRate: inputNumber(purchase.exchangeRate),
          allocationMethod: purchase.allocationMethod,
          comment: purchase.comment ?? "",
          items: purchase.items.map((item) => ({
            variantId: item.variantId,
            quantity: inputNumber(item.quantity),
            unitPrice: inputNumber(item.unitPrice),
          })),
          costs: purchase.costs.map((cost) => ({
            type: cost.type,
            amount: inputNumber(cost.amount),
            currency: cost.currency,
            exchangeRate: inputNumber(cost.exchangeRate),
            comment: cost.comment ?? "",
          })),
          place: purchase.status === "ORDERED",
        }}
      />
    </>
  );
}
