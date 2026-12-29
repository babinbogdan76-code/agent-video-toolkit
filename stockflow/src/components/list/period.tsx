"use client";

import { CalendarRange } from "lucide-react";
import { useState } from "react";
import { ResponsiveDialog } from "@/components/feedback/responsive-dialog";
import { Field } from "@/components/form/field";
import { pillClass, pillRow } from "@/components/list/pills";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFilters } from "@/hooks/use-filters";
import { formatRange } from "@/lib/format";
import { PERIODS, type PeriodKey } from "@/lib/period";
import { cn } from "@/lib/utils";

export interface ActivePeriod {
  key: PeriodKey;
  /** Межі як календарні дні організації, обидві включно. */
  from: string;
  to: string;
}

const MIN_DAY = "2000-01-01";
const MAX_DAY = "2100-12-31";

export function RangeFields({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (range: { from: string; to: string }) => void;
}) {
  return (
    <div className="grid gap-3 min-[375px]:grid-cols-2">
      <Field label="Від">
        {(control) => (
          <Input
            {...control}
            type="date"
            min={MIN_DAY}
            max={to || MAX_DAY}
            value={from}
            onChange={(event) => onChange({ from: event.target.value, to })}
          />
        )}
      </Field>
      <Field label="До">
        {(control) => (
          <Input
            {...control}
            type="date"
            min={from || MIN_DAY}
            max={MAX_DAY}
            value={to}
            onChange={(event) => onChange({ from, to: event.target.value })}
          />
        )}
      </Field>
    </div>
  );
}

/** Вибір довільного періоду. */
export function RangeDialog({
  from,
  to,
  onClose,
  onApply,
}: {
  from: string;
  to: string;
  onClose: () => void;
  onApply: (range: { from: string; to: string }) => void;
}) {
  const [range, setRange] = useState({ from, to });
  const complete = Boolean(range.from && range.to);
  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Довільний період"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Скасувати
          </Button>
          <Button
            disabled={!complete}
            onClick={() => {
              onApply(range.from <= range.to ? range : { from: range.to, to: range.from });
              onClose();
            }}
          >
            Показати
          </Button>
        </>
      }
    >
      <RangeFields {...range} onChange={setRange} />
    </ResponsiveDialog>
  );
}

/** Періоди в один дотик. На вузькому екрані рядок прокручується пальцем. */
export function PeriodTabs({
  value,
  fallback = "30d",
  className,
}: {
  value: ActivePeriod;
  fallback?: PeriodKey;
  className?: string;
}) {
  const { apply, pending } = useFilters();
  const { timezone } = useSession();
  const [choosing, setChoosing] = useState(false);
  const select = (key: PeriodKey): void => {
    if (key === "custom") setChoosing(true);
    else apply({ period: key === fallback ? null : key, from: null, to: null });
  };
  return (
    <>
      <div role="group" aria-label="Період" aria-busy={pending || undefined} className={cn(pillRow, className)}>
        {PERIODS.map(({ key, label }) => {
          const active = key === value.key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => select(key)}
              ref={(node) => {
                // Вибраний період завжди видно, навіть якщо він у кінці рядка.
                if (
                  active &&
                  node &&
                  node.parentElement &&
                  node.offsetLeft + node.offsetWidth > node.parentElement.clientWidth
                )
                  node.parentElement.scrollLeft = node.offsetLeft - 16;
              }}
              className={pillClass(active)}
            >
              {key === "custom" && <CalendarRange aria-hidden className="size-4" />}
              {key === "custom" && active ? formatRange(value.from, value.to, timezone) : label}
            </button>
          );
        })}
      </div>
      {choosing && (
        <RangeDialog
          from={value.from}
          to={value.to}
          onClose={() => setChoosing(false)}
          onApply={(range) => apply({ period: "custom", ...range })}
        />
      )}
    </>
  );
}
