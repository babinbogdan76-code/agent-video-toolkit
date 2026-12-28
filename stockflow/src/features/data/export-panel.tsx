"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { DownloadButton } from "@/components/download-button";
import { Field } from "@/components/form/field";
import { Section } from "@/components/layout/page";
import { withParams } from "@/components/list/pagination";
import { RangeFields } from "@/components/list/period";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { PERIODS, type PeriodKey } from "@/lib/period";
import type { EXPORT_DATASETS } from "@/lib/schemas/exports";

export type DatasetItem = Pick<(typeof EXPORT_DATASETS)[number], "key" | "name" | "description" | "period">;

const FORMATS = [
  { value: "xlsx", label: "Excel" },
  { value: "csv", label: "CSV" },
] as const;
type Format = (typeof FORMATS)[number]["value"];

export function ExportPanel({ datasets }: { datasets: DatasetItem[] }) {
  const [format, setFormat] = useState<Format>("xlsx");
  const [period, setPeriod] = useState<PeriodKey>("month");
  const [range, setRange] = useState({ from: "", to: "" });
  const current = datasets.filter((dataset) => !dataset.period);
  const dated = datasets.filter((dataset) => dataset.period);
  const complete = period !== "custom" || Boolean(range.from && range.to);
  const params = {
    period,
    from: period === "custom" ? range.from : undefined,
    to: period === "custom" ? range.to : undefined,
  };

  return (
    <Section
      title="Експорт"
      actions={
        <Segmented
          label="Формат файлу"
          value={format}
          onValueChange={(value: Format) => setFormat(value)}
          options={FORMATS}
          className="w-40 *:h-8"
        />
      }
      flush
    >
      <DatasetRows datasets={current} params={{ format }} />
      {dated.length > 0 && (
        <>
          <div className="grid gap-3 border-y bg-secondary/40 p-4">
            <Field label="Період для звітів нижче" className="sm:max-w-sm">
              {(control) => (
                <Select {...control} value={period} onChange={(event) => setPeriod(event.target.value as PeriodKey)}>
                  {PERIODS.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {period === "custom" && (
              <div className="sm:max-w-sm">
                <RangeFields {...range} onChange={setRange} />
              </div>
            )}
          </div>
          <DatasetRows datasets={dated} params={{ ...params, format }} disabled={!complete} />
        </>
      )}
    </Section>
  );
}

function DatasetRows({
  datasets,
  params,
  disabled,
}: {
  datasets: DatasetItem[];
  params: Record<string, string | undefined>;
  disabled?: boolean;
}) {
  return (
    <ul className="divide-y">
      {datasets.map((dataset) => (
        <li key={dataset.key} className="flex items-center justify-between gap-4 py-3 pr-3 pl-4">
          <span className="min-w-0">
            <span className="block font-medium">{dataset.name}</span>
            <span className="block text-xs text-pretty text-muted-foreground">{dataset.description}</span>
          </span>
          <DownloadButton
            size="icon"
            variant="secondary"
            disabled={disabled}
            url={withParams(`/api/export/${dataset.key}`, params)}
            aria-label={`Завантажити: ${dataset.name}`}
          >
            <Download />
          </DownloadButton>
        </li>
      ))}
    </ul>
  );
}
