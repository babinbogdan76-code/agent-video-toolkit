import { Download } from "lucide-react";
import Link from "next/link";
import { DownloadButton } from "@/components/download-button";
import { PageHeader } from "@/components/layout/page";
import { withParams } from "@/components/list/pagination";
import { PeriodTabs } from "@/components/list/period";
import type { Period } from "@/lib/period";
import { cn } from "@/lib/utils";

const TABS = [
  { key: "products", href: "/reports", label: "Товари" },
  { key: "categories", href: "/reports/categories", label: "Категорії" },
] as const;

export const periodParams = (period: Period): { period?: string; from?: string; to?: string } => ({
  period: period.key === "30d" ? undefined : period.key,
  from: period.key === "custom" ? period.from : undefined,
  to: period.key === "custom" ? period.to : undefined,
});

/** Спільна шапка звітів: вибраний період зберігається під час переходу між ними. */
export function ReportHeader({
  active,
  period,
  canExport,
  children,
}: {
  active: (typeof TABS)[number]["key"];
  period: Period;
  canExport: boolean;
  children?: React.ReactNode;
}) {
  const params = periodParams(period);
  return (
    <PageHeader
      title="Звіти"
      actions={
        canExport && (
          <DownloadButton
            url={withParams(`/api/export/report-${active}`, { ...params, period: period.key, format: "xlsx" })}
            className="max-lg:size-11 max-lg:px-0"
            aria-label="Завантажити звіт у Excel"
          >
            <Download /> <span className="max-lg:hidden">Excel</span>
          </DownloadButton>
        )
      }
    >
      <div className="grid gap-2.5 lg:flex lg:flex-wrap lg:items-center lg:gap-4">
        <nav aria-label="Вид звіту" className="grid grid-cols-2 rounded-xl bg-secondary p-1 lg:w-64">
          {TABS.map((tab) => (
            <Link
              key={tab.key}
              href={withParams(tab.href, params)}
              aria-current={tab.key === active ? "page" : undefined}
              className={cn(
                "flex h-9 items-center justify-center rounded-lg text-sm font-medium transition-colors lg:h-8",
                tab.key === active ? "bg-card" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
        <PeriodTabs value={period} />
        {children}
      </div>
    </PageHeader>
  );
}
