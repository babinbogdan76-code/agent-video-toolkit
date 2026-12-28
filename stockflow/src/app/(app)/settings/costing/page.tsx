import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { CostingMethod } from "@/features/settings/costing";
import { formatDate } from "@/lib/format";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";

export const metadata: Metadata = { title: "Собівартість" };

export default async function CostingPage() {
  const ctx = await requirePage("settings.manage");
  const settings = await withTenant(ctx.tenantId, (tx) =>
    tx.settings.findFirstOrThrow({ select: { costingMethod: true, costingMethodChangedAt: true } }),
  );
  return (
    <>
      <PageHeader title="Метод собівартості" back={{ href: "/settings", label: "Налаштування" }} />
      <CostingMethod
        method={settings.costingMethod}
        changed={
          settings.costingMethodChangedAt &&
          formatDate(settings.costingMethodChangedAt, ctx.settings.timezone, { year: true })
        }
        owner={ctx.roleKey === "OWNER"}
      />
    </>
  );
}
