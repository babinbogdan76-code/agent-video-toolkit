"use client";

import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { ResponsiveDialog } from "@/components/feedback/responsive-dialog";
import { Field } from "@/components/form/field";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { type FilterValues, useFilters } from "@/hooks/use-filters";
import { cn } from "@/lib/utils";

export interface FilterField {
  name: string;
  label: string;
  options: readonly { value: string; label: string }[];
  /** Назва варіанта «без обмеження». Якщо не вказано, порожнього варіанта немає і діє перший. */
  all?: string;
}

/** На комп'ютері фільтри стоять у рядку, на телефоні сховані за однією кнопкою з лічильником. */
export function Filters({ fields, className }: { fields: readonly FilterField[]; className?: string }) {
  const { values, apply } = useFilters();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FilterValues>({});
  const valueOf = (field: FilterField): string => values.get(field.name) ?? (field.all ? "" : (field.options[0]?.value ?? ""));
  const isActive = (field: FilterField): boolean => valueOf(field) !== (field.all ? "" : (field.options[0]?.value ?? ""));
  const active = fields.filter(isActive).length;
  const reset = (): void => apply(Object.fromEntries(fields.map((field) => [field.name, null])));

  const select = (field: FilterField, value: string, onChange: (value: string) => void, props: { id?: string; compact?: boolean }) => (
    <Select
      id={props.id}
      aria-label={props.compact ? field.label : undefined}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      wrapperClassName={props.compact ? "w-auto" : undefined}
      className={cn(props.compact && "max-w-52 min-w-32", props.compact && isActive(field) && "border-primary font-medium")}
    >
      {field.all && <option value="">{field.all}</option>}
      {field.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  );
  const store = (field: FilterField, value: string): string | null => (!field.all && value === field.options[0]?.value ? null : value);

  return (
    <div className={className}>
      <Button
        variant={active ? "default" : "outline"}
        className="lg:hidden"
        aria-label={active ? `Фільтри, вибрано: ${active}` : "Фільтри"}
        onClick={() => {
          setDraft(Object.fromEntries(fields.map((field) => [field.name, valueOf(field)])));
          setOpen(true);
        }}
      >
        <SlidersHorizontal />
        {active > 0 && <span className="tabular-nums">{active}</span>}
      </Button>

      <div className="hidden flex-wrap items-center gap-2 lg:flex">
        {fields.map((field) => (
          <span key={field.name}>{select(field, valueOf(field), (value) => apply({ [field.name]: store(field, value) }), { compact: true })}</span>
        ))}
        {active > 0 && (
          <Button variant="ghost" size="sm" onClick={reset}>
            Скинути
          </Button>
        )}
      </div>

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
              onClick={() => {
                apply(Object.fromEntries(fields.map((field) => [field.name, store(field, draft[field.name] ?? "")])));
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
            <Field key={field.name} label={field.label}>
              {(control) => select(field, draft[field.name] ?? "", (value) => setDraft({ ...draft, [field.name]: value }), { id: control.id })}
            </Field>
          ))}
        </div>
      </ResponsiveDialog>
    </div>
  );
}
