import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { ImportWizard } from "@/features/data/import-wizard";
import { requirePage } from "@/server/auth/context";

export const metadata: Metadata = { title: "Імпорт товарів" };

export default async function ImportPage() {
  await requirePage("data.import");
  return (
    <>
      <PageHeader title="Імпорт товарів" back={{ href: "/data", label: "Імпорт та експорт" }} />
      <div className="lg:max-w-4xl">
        <ImportWizard />
      </div>
    </>
  );
}
