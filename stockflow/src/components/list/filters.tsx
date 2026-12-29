"use client";

import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { ResponsiveDialog } from "@/components/feedback/responsive-dialog";
import { Field } from "@/components/form/field";
import { type ActivePeriod, RangeDialog, RangeFields } from "@/components/list/period";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { type FilterValues, useFilters } from "@/hooks/use-filters";
import { formatRange } from "@/lib/format";
import { PERIODS } from "@/lib/period";
import { cn } from "@/lib/utils";

export interface FilterField {
  name: string;
  label: string;
  options: readonly { value: string; label: string }[];
  /** Назва варіанта «без обмеження». Якщо не вказано, порожнього варіанта немає і діє перший. */
  all?: string;
}

interface FiltersProps {
  fields: readonly FilterField[];
  /** Фільтр за датою. null: показано весь час. */
  period?: ActivePeriod | null;
  className?: string;
}

/** На комп'ютері фільтри стоять у рядку, на телефоні сховані за однією кнопкою з лічильником. */
export function Filters({ fields: own, period, className }: FiltersProps) {
  const { values, apply } = useFilters();
  const { timezone } = useSession();
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [draft, setDraft] = useState<FilterValues>({});
  const range = { from: period?.from ?? "", to: period?.to ?? "" };
  const fields: readonly FilterField[] =
    period === undefined
      ? own
      : [
          {
            name: "period",
            label: "Період",
            all: "За весь час",
            options: PERIODS.map(({ key, label }) => ({
              value: key,
              label: key === "custom" && period?.key === "custom" ? formatRange(range.from, range.to, timezone) : label,
            })),
          },
          ...own,
        ];
  const valueOf = (field: FilterField): string =>
    values.get(field.name) ?? (field.all ? "" : (field.options[0]?.value ?? ""));
  const isActive = (field: FilterField): boolean =>
    valueOf(field) !== (field.all ? "" : (field.options[0]?.value ?? ""));
  const active = fields.filter(isActive).length;
  const store = (field: FilterField, value: string): string | null =>
    !field.all && value === field.options[0]?.value ? null : value;
  const reset = (): boolean =>
    apply({ ...Object.fromEntries(fields.map((field) => [field.name, null])), from: null, to: null });

  const select = (
    field: FilterField,
    value: string,
    onChange: (value: string) => void,
    props: { id?: string; compact?: boolean },
  ) => (
    <Select
      id={props.id}
      aria-label={props.compact ? field.label : undefined}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      wrapperClassName={props.compact ? "w-auto" : undefined}
      className={cn(
        props.compact && "max-w-52 min-w-32",
        props.compact && isActive(field) && "border-primary font-medium",
      )}
    >
      {field.all && <option value="">{field.all}</option>}
      {field.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  );
  const change = (field: FilterField, value: string): void => {
    if (field.name !== "period") apply({ [field.name]: store(field, value) });
    else if (value === "custom") setChoosing(true);
    else apply({ period: value, from: null, to: null });
  };
  const incomplete = draft.period === "custom" && !(draft.from && draft.to);

  return (
    <div className={className}>
      <Button
        variant={active ? "default" : "outline"}
        className="lg:hidden"
        aria-label={active ? `Фільтри, вибрано: ${active}` : "Фільтри"}
        onClick={() => {
          setDraft({ ...Object.fromEntries(fields.map((field) => [field.name, valueOf(field)])), ...range });
          setOpen(true);
        }}
      >
        <SlidersHorizontal />
        {active > 0 && <span className="tabular-nums">{active}</span>}
      </Button>

      <div className="hidden flex-wrap items-center gap-2 lg:flex">
        {fields.map((field) => (
          <span key={field.name}>
            {select(field, valueOf(field), (value) => change(field, value), { compact: true })}
          </span>
        ))}
        {active > 0 && (
          <Button variant="ghost" size="sm" onClick={reset}>
            Скинути
          </Button>
        )}
      </div>
      {choosing && (
        <RangeDialog
          {...range}
          onClose={() => setChoosing(false)}
          onApply={(chosen) => apply({ period: "custom", ...chosen })}
        />
      )}

      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title="Фільтри"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                reset();
                setOpen(false);
              }}
            >
              Скинути
            </Button>
            <Button
              disabled={incomplete}
              onClick={() => {
                const custom = draft.period === "custom";
                apply({
                  ...Object.fromEntries(fields.map((field) => [field.name, store(field, draft[field.name] ?? "")])),
                  ...(period === undefined ? {} : { from: custom ? draft.from : null, to: custom ? draft.to : null }),
                });
                setOpen(false);
              }}
            >
              Застосувати
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          {fields.map((field) => (
            <div key={field.name} className="grid gap-3">
              <Field label={field.label}>
                {(control) =>
                  select(field, draft[field.name] ?? "", (value) => setDraft({ ...draft, [field.name]: value }), {
                    id: control.id,
                  })
                }
              </Field>
              {field.name === "period" && draft.period === "custom" && (
                <RangeFields
                  from={draft.from ?? ""}
                  to={draft.to ?? ""}
                  onChange={(chosen) => setDraft({ ...draft, ...chosen })}
                />
              )}
            </div>
          ))}
        </div>
      </ResponsiveDialog>
    </div>
  );
}
