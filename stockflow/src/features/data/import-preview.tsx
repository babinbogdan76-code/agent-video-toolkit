"use client";

import { ChevronLeft, ChevronRight, SearchCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { POST as CommitRoute } from "@/app/api/import/[id]/commit/route";
import type { POST as PreviewRoute } from "@/app/api/import/[id]/preview/route";
import { EmptyState } from "@/components/feedback/empty-state";
import { Notice } from "@/components/feedback/notice";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { SubmitBar } from "@/components/form/submit-bar";
import { Rows, Section } from "@/components/layout/page";
import { pillClass, pillRow } from "@/components/list/pills";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RadioCard, RadioGroup } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { useAction } from "@/hooks/use-action";
import { api, messageOf } from "@/lib/api";
import { IMPORT_FIELDS, type ImportField, type ImportMapping } from "@/lib/domain/product-import";
import {
  PRODUCTS_FORMS,
  VARIANTS_FORMS,
  formatCount,
  formatMoney,
  formatNumber,
  formatQuantity,
  inputNumber,
} from "@/lib/format";
import type { ImportRowFilter } from "@/lib/schemas/imports";
import { UNIT_INFO, type Unit } from "@/lib/units";
import type { ImportPreview as Preview, ImportResult, ImportUpload } from "@/server/services/imports";
import { cn } from "@/lib/utils";

const ACTIONS = {
  create: { label: "Новий товар", variant: "success" },
  variant: { label: "Новий варіант", variant: "success" },
  update: { label: "Зміни", variant: "info" },
  same: { label: "Без змін", variant: "neutral" },
  error: { label: "Помилка", variant: "danger" },
} as const;

const FIELD_LABELS = Object.fromEntries(IMPORT_FIELDS.map((field) => [field.key, field.label])) as Record<
  ImportField,
  string
>;
const display = (field: ImportField, value: string | null): string => {
  if (value === null || value === "") return "порожньо";
  if (field === "unit") return UNIT_INFO[value as Unit]?.short ?? value;
  return /Price$|minStock|weightKg|quantity/.test(field) ? inputNumber(value) : value;
};

interface PreviewState {
  data: Preview | null;
  error: string | null;
  loading: boolean;
}

export function ImportPreview({
  upload,
  mapping,
  onBack,
  onDone,
}: {
  upload: ImportUpload;
  mapping: ImportMapping;
  onBack: () => void;
  onDone: (result: ImportResult) => void;
}) {
  const [filter, setFilter] = useState<ImportRowFilter>("all");
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [existing, setExisting] = useState<"skip" | "update">("skip");
  const [state, setState] = useState<PreviewState>({ data: null, error: null, loading: true });
  const action = useAction<typeof CommitRoute>("POST", `/api/import/${upload.id}/commit`, {
    idempotent: true,
    refresh: false,
    timeoutMs: 180_000,
    onSuccess: onDone,
  });

  useEffect(() => {
    let active = true;
    api<typeof PreviewRoute>("POST", `/api/import/${upload.id}/preview`, {
      body: { mapping, filter, page },
      timeoutMs: 60_000,
    })
      .then((data) => active && setState({ data, error: null, loading: false }))
      .catch(
        (error: unknown) => active && setState((before) => ({ ...before, error: messageOf(error), loading: false })),
      );
    return () => {
      active = false;
    };
  }, [upload.id, mapping, filter, page, attempt]);

  const show = useCallback((next: { filter?: ImportRowFilter; page?: number }) => {
    setState((before) => ({ ...before, loading: true }));
    if (next.filter) setFilter(next.filter);
    setPage(next.page ?? 1);
  }, []);
  const again = (): void => {
    setState((before) => ({ ...before, loading: true }));
    setAttempt((value) => value + 1);
  };

  const { data, error, loading } = state;
  if (!data) {
    return (
      <Section>
        {error ? (
          <Notice
            kind="danger"
            title="Перевірити файл не вдалося"
            actions={
              <Button size="sm" variant="outline" onClick={again}>
                Спробувати ще раз
              </Button>
            }
          >
            {error}
          </Notice>
        ) : (
          <div className="grid min-h-40 place-items-center">
            <Spinner label="Перевіряю файл" />
          </div>
        )}
      </Section>
    );
  }

  const { counts } = data;
  const updates = existing === "update" ? counts.updated : 0;
  const total = counts.variants + updates;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const tabs: { key: ImportRowFilter; label: string; count: number }[] = [
    { key: "all", label: "Усі", count: counts.variants + counts.updated + counts.same + counts.errors },
    { key: "new", label: "Нові", count: counts.variants },
    { key: "existing", label: "Уже є", count: counts.updated + counts.same },
    { key: "errors", label: "Помилки", count: counts.errors },
  ];

  return (
    <>
      <Section title="Що зміниться">
        <ul className="grid grid-cols-1 gap-1.5 text-sm">
          <Line
            value={counts.variants}
            label="буде додано"
            detail={
              counts.created > 0
                ? `${formatCount(counts.created, PRODUCTS_FORMS)}, ${formatCount(counts.variants, VARIANTS_FORMS)}`
                : undefined
            }
          />
          <Line value={counts.updated} label="уже є в каталозі, у файлі інші дані" />
          <Line value={counts.same} label="уже є в каталозі без змін" />
          <Line value={counts.errors} label="з помилками, їх буде пропущено" danger />
        </ul>
        {(counts.categories.length > 0 ||
          counts.suppliers.length > 0 ||
          counts.quantity > 0 ||
          counts.withoutPrice > 0) && (
          <ul className="mt-3 grid gap-1 border-t pt-3 text-xs text-muted-foreground">
            {counts.categories.length > 0 && <li>З'являться категорії: {counts.categories.join(", ")}</li>}
            {counts.suppliers.length > 0 && <li>З'являться постачальники: {counts.suppliers.join(", ")}</li>}
            {counts.quantity > 0 && (
              <li>Початкові залишки буде оприбутковано на основний склад, позицій: {counts.quantity}</li>
            )}
            {counts.withoutPrice > 0 && (
              <li>Без ціни продажу, позицій: {counts.withoutPrice}. Їх можна буде продати, щойно вкажете ціну.</li>
            )}
          </ul>
        )}
      </Section>

      {counts.updated > 0 && (
        <Section title="Що робити з наявними товарами">
          <RadioGroup value={existing} onValueChange={(value) => setExisting(value as "skip" | "update")}>
            <RadioCard value="skip" title="Не змінювати" description="Додати лише нові позиції, наявні лишити як є." />
            <RadioCard
              value="update"
              title="Оновити даними з файлу"
              description="Зміни видно нижче в кожному рядку. Залишки не зміняться, порожні клітинки нічого не стирають."
            />
          </RadioGroup>
        </Section>
      )}

      <section aria-label="Рядки файлу" className="grid min-w-0 gap-3">
        <div role="group" aria-label="Які рядки показати" className={pillRow}>
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              aria-pressed={tab.key === filter}
              onClick={() => show({ filter: tab.key })}
              className={pillClass(tab.key === filter)}
            >
              {tab.label}{" "}
              <span className={cn("tabular-nums", tab.key === filter ? "opacity-75" : "text-muted-foreground")}>
                {formatNumber(tab.count)}
              </span>
            </button>
          ))}
        </div>
        {error && (
          <Notice
            kind="danger"
            actions={
              <Button size="sm" variant="outline" onClick={again}>
                Спробувати ще раз
              </Button>
            }
          >
            {error}
          </Notice>
        )}
        {data.rows.length > 0 ? (
          <Rows className={cn("transition-opacity", loading && "opacity-50")} aria-busy={loading || undefined}>
            {data.rows.map((row) => (
              <li key={row.line} className="grid grid-cols-1 gap-1.5 px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 font-medium break-words">
                    {[row.name || "Без назви", row.variant].filter(Boolean).join(", ")}
                  </p>
                  <Badge variant={ACTIONS[row.action].variant}>{ACTIONS[row.action].label}</Badge>
                </div>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {[
                    `Рядок ${row.line}`,
                    row.sku ?? row.existing?.sku,
                    row.category,
                    row.salePrice !== null && `ціна ${formatMoney(row.salePrice, row.saleCurrency)}`,
                    row.quantity !== null &&
                      (row.action === "create" || row.action === "variant") &&
                      `залишок ${formatQuantity(row.quantity, row.unit)}`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </p>
                {row.changes.length > 0 && (
                  <dl className="grid grid-cols-1 gap-1 rounded-lg bg-secondary/60 px-3 py-2 text-xs">
                    {row.changes.map((change) => (
                      <div key={change.field} className="flex flex-wrap gap-x-1.5">
                        <dt className="text-muted-foreground">{FIELD_LABELS[change.field]}:</dt>
                        <dd className="min-w-0 break-words">
                          <s className="text-muted-foreground">{display(change.field, change.before)}</s>{" "}
                          <span className="font-medium">{display(change.field, change.after)}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                {row.errors.map((text) => (
                  <p key={text} className="text-xs font-medium text-destructive">
                    {text}
                  </p>
                ))}
                {row.info.map((text) => (
                  <p key={text} className="text-xs text-muted-foreground">
                    {text}
                  </p>
                ))}
              </li>
            ))}
          </Rows>
        ) : (
          <EmptyState
            icon={SearchCheck}
            title={filter === "errors" ? "Помилок немає" : "Таких рядків немає"}
            className="py-8"
          />
        )}
        {pages > 1 && (
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground tabular-nums">
              Сторінка {page} із {pages}
            </p>
            <span className="flex gap-2">
              <Button
                variant="outline"
                size="icon"
                aria-label="Попередня сторінка"
                disabled={page === 1 || loading}
                onClick={() => show({ page: page - 1 })}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Наступна сторінка"
                disabled={page === pages || loading}
                onClick={() => show({ page: page + 1 })}
              >
                <ChevronRight />
              </Button>
            </span>
          </div>
        )}
      </section>

      <Unconfirmed action={action} what="імпорт товарів" />
      <SubmitBar>
        <Button variant="outline" disabled={action.pending} onClick={onBack}>
          До стовпців
        </Button>
        <Button
          pending={action.pending}
          disabled={total === 0 || action.unconfirmed}
          onClick={() =>
            void action
              .run({
                existing,
                expected: {
                  created: counts.created,
                  variants: counts.variants,
                  updated: counts.updated,
                  errors: counts.errors,
                },
              })
              .then((result) => result ?? again())
          }
        >
          {total > 0 ? `Завантажити ${formatNumber(total)}` : "Нічого завантажувати"}
        </Button>
      </SubmitBar>
    </>
  );
}

function Line({ value, label, detail, danger }: { value: number; label: string; detail?: string; danger?: boolean }) {
  if (value === 0) return null;
  return (
    <li className={cn("flex flex-wrap items-baseline gap-x-2", danger && "text-destructive")}>
      <b className="min-w-7 font-semibold tabular-nums">{formatNumber(value)}</b>
      <span>{label}</span>
      {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
    </li>
  );
}
