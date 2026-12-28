import type { Metadata } from "next";
import { SaleScreen } from "@/features/sales/sale-screen";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { popularItems } from "@/server/repositories/catalog";
import { listWarehouses } from "@/server/repositories/stock";
import { loadRates } from "@/server/services/rates";

export const metadata: Metadata = { title: "Продаж" };

const POPULAR = 18;

export default async function SalePage() {
  const ctx = await requirePage("sales.create");
  const data = await withTenant(ctx.tenantId, async (tx) => {
    const warehouses = await listWarehouses(tx);
    const main = warehouses.find((warehouse) => warehouse.isDefault) ?? warehouses[0];
    return {
      warehouses: warehouses.map(({ id, name, isDefault }) => ({ id, name, isDefault })),
      popular: await popularItems(tx, ctx, main?.id ?? null, POPULAR),
      rates: await loadRates(tx, ctx),
    };
  });
  return <SaleScreen {...data} allowNegative={ctx.settings.allowNegativeStock} />;
}
