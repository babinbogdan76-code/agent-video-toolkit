import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { Calculator } from "@/features/purchases/calculator";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { listCalculations } from "@/server/services/calculations";
import { loadRates } from "@/server/services/rates";
import { supplierOptions } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Калькулятор імпорту" };

export default async function CalculatorPage() {
  const ctx = await requirePage("purchases.view");
  const { saved, suppliers, rates } = await withTenant(ctx.tenantId, async (tx) => ({
    saved: await listCalculations(tx),
    suppliers: await supplierOptions(tx),
    rates: await loadRates(tx, ctx),
  }));
  return (
    <>
      <PageHeader title="Калькулятор імпорту" back={{ href: "/more", label: "Ще" }} />
      <Calculator saved={saved} suppliers={suppliers} rates={rates} timezone={ctx.settings.timezone} />
    </>
  );
}
