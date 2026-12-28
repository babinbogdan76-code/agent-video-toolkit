import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { InstallGuide } from "@/features/settings/install-guide";
import { requirePage } from "@/server/auth/context";

export const metadata: Metadata = { title: "StockFlow на телефоні" };

export default async function InstallPage() {
  await requirePage();
  return (
    <>
      <PageHeader title="StockFlow на телефоні" back={{ href: "/settings", label: "Налаштування" }} />
      <InstallGuide />
    </>
  );
}
