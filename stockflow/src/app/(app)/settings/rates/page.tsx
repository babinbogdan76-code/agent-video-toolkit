import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { RatesForm } from "@/features/settings/rates-form";
import { formatDate, inputNumber } from "@/lib/format";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";

export const metadata: Metadata = { title: "Курси валют" };

export default async function RatesPage() {
  const ctx = await requirePage("settings.manage");
  const rows = await withTenant(ctx.tenantId, (tx) =>
    tx.exchangeRate.findMany({ select: { currency: true, rate: true, updatedAt: true } }),
  );
  const of = (currency: string) => {
    const row = rows.find((item) => item.currency === currency);
    return {
      rate: row ? inputNumber(row.rate) : "",
      updated: row ? formatDate(row.updatedAt, ctx.settings.timezone, { year: true }) : null,
    };
  };
  return (
    <>
      <PageHeader title="Курси валют" back={{ href: "/settings", label: "Налаштування" }} />
      <RatesForm rates={{ USD: of("USD"), EUR: of("EUR"), CNY: of("CNY") }} />
    </>
  );
}
