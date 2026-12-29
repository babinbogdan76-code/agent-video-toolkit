"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Notice } from "@/components/feedback/notice";
import { SubmitBar } from "@/components/form/submit-bar";
import { Section } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import type { ImportField, ImportMapping } from "@/lib/domain/product-import";
import { formatNumber, plural } from "@/lib/format";
import type { ImportUpload } from "@/server/services/imports";

/** Який стовпець файлу до якого поля належить. Знайомі назви розпізнаються самі, решту вказує людина. */
export function ImportColumns({
  upload,
  onBack,
  onDone,
}: {
  upload: ImportUpload;
  onBack: () => void;
  onDone: (mapping: ImportMapping) => void;
}) {
  const [mapping, setMapping] = useState<ImportMapping>(upload.mapping);
  // Порядок рядків не стрибає під час вибору: розпізнані на початку поля лишаються вгорі.
  const [first] = useState(
    () =>
      new Set<ImportField>(
        upload.fields.filter(({ key }) => key === "name" || upload.mapping[key] !== undefined).map(({ key }) => key),
      ),
  );
  const used = new Set(Object.values(mapping));
  const ignored = upload.columns.filter((_, index) => !used.has(index));

  const assign = (field: ImportField, value: string): void => {
    const column = value === "" ? undefined : Number(value);
    // Один стовпець належить одному полю: попереднє поле його втрачає.
    const rest = Object.entries(mapping).filter(([key, index]) => key !== field && index !== column);
    setMapping({ ...Object.fromEntries(rest), ...(column === undefined ? {} : { [field]: column }) });
  };
  const sample = (column: number | undefined): string =>
    column === undefined
      ? ""
      : upload.sample
          .map((row) => row[column]?.trim())
          .filter(Boolean)
          .join("; ");

  const row = (field: ImportUpload["fields"][number]) => {
    const column = mapping[field.key];
    return (
      <li
        key={field.key}
        className="grid gap-1.5 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:items-center sm:gap-6"
      >
        <label htmlFor={`column-${field.key}`}>
          <span className="block text-sm font-medium">{field.label}</span>
          <span className="block text-xs text-pretty text-muted-foreground">{field.hint}</span>
        </label>
        <span className="min-w-0">
          <Select
            id={`column-${field.key}`}
            value={column ?? ""}
            aria-invalid={(field.key === "name" && column === undefined) || undefined}
            onChange={(event) => assign(field.key, event.target.value)}
          >
            <option value="">Немає у файлі</option>
            {upload.columns.map((name, index) => (
              <option key={index} value={index}>
                {name || `Стовпець ${index + 1}`}
              </option>
            ))}
          </Select>
          {sample(column) && (
            <span className="mt-1 block truncate text-xs text-muted-foreground">Наприклад: {sample(column)}</span>
          )}
        </span>
      </li>
    );
  };
  const others = upload.fields.filter(({ key }) => !first.has(key));

  return (
    <>
      <p className="px-1 text-sm">
        <b className="font-semibold break-all">{upload.fileName}</b>, {formatNumber(upload.rowsTotal)}{" "}
        {plural(upload.rowsTotal, ["рядок", "рядки", "рядків"])}
      </p>
      {mapping.name === undefined && (
        <Notice kind="warning">Вкажіть, у якому стовпці назва товару. Без неї завантажити файл не можна.</Notice>
      )}
      <Section title="Поля з файлу" flush>
        <ul className="divide-y">{upload.fields.filter(({ key }) => first.has(key)).map(row)}</ul>
      </Section>
      {others.length > 0 && (
        <details className="group overflow-hidden rounded-2xl border bg-card" open={ignored.length > 0}>
          <summary className="flex min-h-13 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
            <span>
              <span className="block font-medium">Не знайдено у файлі: {others.length}</span>
              {ignored.length > 0 && (
                <span className="block text-xs text-pretty text-muted-foreground">
                  Стовпці, які не буде завантажено: {ignored.map((name) => name || "без назви").join(", ")}
                </span>
              )}
            </span>
            <ChevronDown
              aria-hidden
              className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </summary>
          <ul className="divide-y border-t">{others.map(row)}</ul>
        </details>
      )}
      <SubmitBar>
        <Button variant="outline" onClick={onBack}>
          Інший файл
        </Button>
        <Button disabled={mapping.name === undefined} onClick={() => onDone(mapping)}>
          Перевірити
        </Button>
      </SubmitBar>
    </>
  );
}
