import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { IntegrityCheck } from "@/features/settings/integrity";
import { requirePage } from "@/server/auth/context";

export const metadata: Metadata = { title: "Перевірка обліку" };

export default async function IntegrityPage() {
  const ctx = await requirePage("settings.manage");
  return (
    <>
      <PageHeader title="Перевірка обліку" back={{ href: "/settings", label: "Налаштування" }} />
      <IntegrityCheck owner={ctx.roleKey === "OWNER"} timezone={ctx.settings.timezone} />
    </>
  );
}
