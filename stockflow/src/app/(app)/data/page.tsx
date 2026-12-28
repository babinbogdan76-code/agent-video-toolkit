import { ChevronRight, FileDown, FileUp } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { DownloadButton } from "@/components/download-button";
import { PageHeader, Section, Stack } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { ExportPanel } from "@/features/data/export-panel";
import { EXPORT_DATASETS } from "@/lib/schemas/exports";
import { can, requireAnyPermission } from "@/server/auth/context";

export const metadata: Metadata = { title: "Імпорт та експорт" };

export default async function DataPage() {
  const ctx = await requireAnyPermission("data.import", "data.export");
  const datasets = can(ctx, "data.export")
    ? EXPORT_DATASETS.filter((dataset) => dataset.permissions.every((key) => can(ctx, key))).map(
        ({ key, name, description, period }) => ({ key, name, description, period }),
      )
    : [];
  return (
    <>
      <PageHeader title="Імпорт та експорт" />
      <Stack className="lg:max-w-4xl">
        {can(ctx, "data.import") && (
          <Section title="Імпорт товарів">
            <p className="text-sm text-pretty">
              Завантажте таблицю Excel або CSV із товарами. Спершу ви побачите, що буде додано, що зміниться і де
              помилки. Без вашого підтвердження каталог не зміниться.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button asChild>
                <Link href="/data/import">
                  <FileUp /> Завантажити товари
                </Link>
              </Button>
              <DownloadButton url="/api/import/template">
                <FileDown /> Шаблон файлу
              </DownloadButton>
            </div>
          </Section>
        )}
        <ExportPanel datasets={datasets} />
        {can(ctx, "audit.view") && (
          <Button asChild variant="ghost" size="sm" className="justify-self-start">
            <Link href="/settings/audit?q=експорт">
              Хто і що вивантажував <ChevronRight />
            </Link>
          </Button>
        )}
      </Stack>
    </>
  );
}
