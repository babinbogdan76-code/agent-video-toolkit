import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { AddWarehouseButton, WarehouseList } from "@/features/settings/warehouses";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { listWarehouses } from "@/server/repositories/stock";

export const metadata: Metadata = { title: "Склади" };

export default async function WarehousesPage() {
  const ctx = await requirePage("settings.manage");
  const all = await withTenant(ctx.tenantId, (tx) => listWarehouses(tx, true));
  return (
    <>
      <PageHeader title="Склади" back={{ href: "/settings", label: "Налаштування" }} actions={<AddWarehouseButton />} />
      <WarehouseList
        warehouses={all
          .filter((item) => !item.archivedAt)
          .map(({ id, name, address, isDefault }) => ({ id, name, address, isDefault }))}
        archived={all.filter((item) => item.archivedAt).map((item) => item.name)}
      />
    </>
  );
}
