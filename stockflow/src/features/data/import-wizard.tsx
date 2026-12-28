"use client";

import { FileDown, FileUp } from "lucide-react";
import { useRef, useState } from "react";
import type { POST as UploadRoute } from "@/app/api/import/route";
import { DownloadButton } from "@/components/download-button";
import { Section } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { ImportColumns } from "@/features/data/import-columns";
import { ImportPreview } from "@/features/data/import-preview";
import { ImportSummary } from "@/features/data/import-summary";
import { showProblem } from "@/hooks/use-action";
import { uploadFile } from "@/lib/api";
import type { ImportMapping } from "@/lib/domain/product-import";
import { IMPORT_MAX_BYTES } from "@/lib/file-limits";
import type { ImportResult, ImportUpload } from "@/server/services/imports";
import { cn } from "@/lib/utils";

const STEPS = ["Файл", "Стовпці", "Перевірка"] as const;

type Stage =
  | { name: "file" }
  | { name: "columns"; upload: ImportUpload }
  | { name: "preview"; upload: ImportUpload; mapping: ImportMapping }
  | { name: "done"; result: ImportResult };

/** Три кроки: файл, відповідність стовпців, перевірка. До останньої кнопки каталог не змінюється. */
export function ImportWizard() {
  const [stage, setStage] = useState<Stage>({ name: "file" });
  if (stage.name === "done") return <ImportSummary result={stage.result} onAgain={() => setStage({ name: "file" })} />;
  const step = stage.name === "file" ? 0 : stage.name === "columns" ? 1 : 2;
  return (
    <div className="grid min-w-0 gap-5">
      <ol className="flex gap-1.5" aria-label="Кроки імпорту">
        {STEPS.map((label, index) => (
          <li key={label} aria-current={index === step ? "step" : undefined} className="flex-1">
            <span
              aria-hidden
              className={cn("block h-1 rounded-full", index <= step ? "bg-foreground" : "bg-input/50")}
            />
            <span className={cn("mt-1.5 block text-xs", index === step ? "font-semibold" : "text-muted-foreground")}>
              {index + 1}. {label}
            </span>
          </li>
        ))}
      </ol>
      {stage.name === "file" && <ImportFile onUploaded={(upload) => setStage({ name: "columns", upload })} />}
      {stage.name === "columns" && (
        <ImportColumns
          upload={stage.upload}
          onBack={() => setStage({ name: "file" })}
          onDone={(mapping) => setStage({ name: "preview", upload: stage.upload, mapping })}
        />
      )}
      {stage.name === "preview" && (
        <ImportPreview
          upload={stage.upload}
          mapping={stage.mapping}
          onBack={() => setStage({ name: "columns", upload: { ...stage.upload, mapping: stage.mapping } })}
          onDone={(result) => setStage({ name: "done", result })}
        />
      )}
    </div>
  );
}

function ImportFile({ onUploaded }: { onUploaded: (upload: ImportUpload) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const send = async (file: File | undefined): Promise<void> => {
    if (!file || pending) return;
    if (!/\.(xlsx|csv|tsv|txt)$/i.test(file.name)) {
      setError(
        /\.xls$/i.test(file.name)
          ? "Старий формат .xls не підтримується. Відкрийте файл в Excel і збережіть як .xlsx."
          : "Потрібен файл Excel (.xlsx) або CSV.",
      );
      return;
    }
    if (file.size > IMPORT_MAX_BYTES) {
      setError("Файл більший за 5 МБ. Розділіть його на частини.");
      return;
    }
    setError(null);
    setPending(true);
    try {
      onUploaded(
        await uploadFile<typeof UploadRoute>("/api/import", file, {
          "x-file-name": encodeURIComponent(file.name),
          "content-type": "application/octet-stream",
        }),
      );
    } catch (problem) {
      showProblem(problem);
    } finally {
      setPending(false);
    }
  };

  return (
    <Section>
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          void send(event.dataTransfer.files[0]);
        }}
        className={cn(
          "grid justify-items-center gap-3 rounded-xl border border-dashed border-input px-4 py-10 text-center transition-colors",
          over && "border-primary bg-accent",
        )}
      >
        <FileUp aria-hidden className="size-8 text-muted-foreground" strokeWidth={1.5} />
        <p className="max-w-sm text-sm text-pretty">
          Оберіть таблицю Excel (.xlsx) або CSV із назвами стовпців у першому рядку.
          <span className="mt-1 block text-xs text-muted-foreground">До 5000 рядків і 5 МБ за один раз</span>
        </p>
        <input
          ref={input}
          type="file"
          aria-label="Файл із товарами"
          accept=".xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            void send(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <Button pending={pending} onClick={() => input.current?.click()}>
          Обрати файл
        </Button>
        {error && (
          <p role="alert" className="max-w-sm text-sm text-pretty text-destructive">
            {error}
          </p>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-60 text-xs text-pretty text-muted-foreground">
          Не маєте готової таблиці? У шаблоні вже є всі стовпці, а на другому аркуші пояснення до них.
        </p>
        <DownloadButton url="/api/import/template" size="sm">
          <FileDown /> Шаблон
        </DownloadButton>
      </div>
    </Section>
  );
}
