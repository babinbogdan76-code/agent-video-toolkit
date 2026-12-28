import type { Metadata } from "next";
import { z } from "zod";
import { PageHeader } from "@/components/layout/page";
import { PurchaseForm } from "@/features/purchases/purchase-form";
import { inputNumber, localDate } from "@/lib/format";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { catalogByIds } from "@/server/repositories/catalog";
import { listWarehouses } from "@/server/repositories/stock";
import { loadRates } from "@/server/services/rates";
import { supplierOptions } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Нова закупівля" };

const uuid = z.uuid().optional().catch(undefined);
const querySchema = z.object({ supplier: uuid, variant: uuid, copy: uuid });

export default async function NewPurchasePage({ searchParams }: PageProps<"/purchases/new">) {
  const ctx = await requirePage("purchases.manage");
  const query = querySchema.parse(await searchParams);
  const { suppliers, warehouses, rates, items, source } = await withTenant(ctx.tenantId, async (tx) => {
    // «Повторити закупівлю» бере товари, ціни та витрати попередньої. Архівні товари замовити вже не можна.
    const copied = query.copy
      ? await tx.purchase.findFirst({
          where: { id: query.copy },
          include: { items: { orderBy: { sortOrder: "asc" } }, costs: { orderBy: { sortOrder: "asc" } } },
        })
      : null;
    const ids = copied ? copied.items.map((item) => item.variantId) : query.variant ? [query.variant] : [];
    return {
      suppliers: await supplierOptions(tx),
      warehouses: await listWarehouses(tx),
      rates: await loadRates(tx, ctx),
      items: await catalogByIds(tx, ctx, ids, null),
      source: copied,
    };
  });
  const supplier = suppliers.find((candidate) => candidate.id === (source?.supplierId ?? query.supplier));
  const currency = source?.currency ?? supplier?.currency ?? "UAH";
  const rate = rates[currency];

  return (
    <>
      <PageHeader title="Нова закупівля" back={{ href: "/purchases", label: "Закупівлі" }} />
      <PurchaseForm
        source={query.copy ?? query.variant ?? query.supplier}
        suppliers={suppliers}
        warehouses={warehouses}
        rates={rates}
        items={items}
        initial={{
          supplierId: supplier?.id ?? "",
          warehouseId:
            warehouses.find((warehouse) => (source ? warehouse.id === source.warehouseId : warehouse.isDefault))?.id ??
            warehouses[0]?.id ??
            "",
          orderDate: localDate(new Date(), ctx.settings.timezone),
          expectedDate: "",
          currency,
          exchangeRate: inputNumber(rate),
          allocationMethod: source?.allocationMethod ?? "BY_VALUE",
          comment: "",
          items: source
            ? source.items
                .filter((line) => items.some((item) => item.id === line.variantId))
                .map((line) => ({
                  variantId: line.variantId,
                  quantity: inputNumber(line.quantity),
                  unitPrice: inputNumber(line.unitPrice),
                }))
            : items.map((item) => ({
                variantId: item.id,
                quantity: "1",
                unitPrice: item.purchase_currency === currency ? inputNumber(item.purchase_price) : "",
              })),
          costs: (source?.costs ?? []).map((cost) => ({
            type: cost.type,
            amount: inputNumber(cost.amount),
            currency: cost.currency,
            exchangeRate: inputNumber(rates[cost.currency] ?? cost.exchangeRate),
            comment: cost.comment ?? "",
          })),
          place: false,
        }}
      />
    </>
  );
}
