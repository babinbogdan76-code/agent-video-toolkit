import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page";
import { ReturnForm } from "@/features/returns/return-form";
import { dec } from "@/lib/decimal";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { orNotFound } from "@/server/page";
import { loadRates } from "@/server/services/rates";
import { getSale } from "@/server/services/sales";

export const metadata: Metadata = { title: "Повернення" };

export default async function ReturnPage({ params }: PageProps<"/sales/[id]/return">) {
  const ctx = await requirePage("returns.create");
  const { id } = await params;
  const { sale, rates } = await orNotFound(id, () =>
    withTenant(ctx.tenantId, async (tx) => ({ sale: await getSale(tx, ctx, id), rates: await loadRates(tx, ctx) })),
  );
  if (sale.status === "RETURNED") redirect(`/sales/${id}`);
  const money = sale.payments
    .filter((payment) => payment.kind === "SALE" && payment.method !== "EXCHANGE")
    .sort((a, b) => dec(b.amount).comparedTo(a.amount));

  return (
    <>
      <PageHeader
        title={`Повернення за чеком ${sale.number}`}
        back={{ href: `/sales/${id}`, label: `Чек ${sale.number}` }}
      />
      <ReturnForm
        sale={{
          id,
          number: sale.number,
          total: sale.total,
          warehouse: sale.warehouse,
          paidBy: money[0]?.method === "CASHLESS" ? "CASHLESS" : "CASH",
          items: sale.items
            .filter((item) => dec(item.returnable).greaterThan(0))
            .map(
              ({
                id: itemId,
                variantId,
                productName,
                variantName,
                unit,
                quantity,
                unitPrice,
                total,
                returnedQuantity,
                returnable,
              }) => ({
                id: itemId,
                variantId,
                productName,
                variantName,
                unit,
                quantity,
                unitPrice,
                total,
                returnedQuantity,
                returnable,
              }),
            ),
        }}
        rates={rates}
        allowNegative={ctx.settings.allowNegativeStock}
      />
    </>
  );
}
