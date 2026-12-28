"use client";

import { useId, useState } from "react";
import { ResponsiveDialog } from "@/components/feedback/responsive-dialog";
import { Field } from "@/components/form/field";
import { NumberInput } from "@/components/form/fields";
import { Fact, Facts } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Difference } from "@/features/inventory/difference";
import type { CountState } from "@/features/inventory/use-counting";
import { dec } from "@/lib/decimal";
import { formatQuantity, inputNumber } from "@/lib/format";
import { cleanNumber } from "@/lib/schemas/common";
import { UNIT_INFO, type Unit } from "@/lib/units";

/** Повертає очищене число або пояснення, чому його не можна записати. */
export function parseCount(text: string, unit: Unit): { value: string } | { error: string } {
  const value = cleanNumber(text);
  if (value === "") return { error: "Введіть кількість. Якщо товару немає, запишіть 0" };
  if (!/^\d+(\.\d+)?$/.test(value)) return { error: "Кількість має бути числом, не меншим за нуль" };
  if (!UNIT_INFO[unit].fractional && !dec(value).isInteger())
    return { error: `Товар рахують цілими одиницями (${UNIT_INFO[unit].short})` };
  if (dec(value).decimalPlaces() > 3) return { error: "Не більше трьох знаків після коми" };
  return { value: dec(value).toFixed() };
}

interface CountDialogProps {
  name: string;
  detail: string;
  unit: Unit;
  state: CountState;
  onClose: () => void;
  onSave: (quantity: string | null) => void;
}

export function CountDialog({ name, detail, unit, state, onClose, onSave }: CountDialogProps) {
  const id = useId();
  const [text, setText] = useState(state.counted === null ? "" : inputNumber(state.counted));
  const [error, setError] = useState<string>();
  const parsed = parseCount(text, unit);
  const save = (): void => {
    if ("error" in parsed) setError(parsed.error);
    else onSave(parsed.value);
  };
  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={name}
      description={detail}
      footer={
        <>
          {state.counted !== null && (
            <Button variant="secondary" onClick={() => onSave(null)}>
              Скинути
            </Button>
          )}
          <Button type="submit" form={id}>
            Записати
          </Button>
        </>
      }
    >
      <form
        id={id}
        noValidate
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <Field label="Фактична кількість" error={error}>
          {(control) => (
            <NumberInput
              {...control}
              autoFocus
              inputMode={UNIT_INFO[unit].fractional ? "decimal" : "numeric"}
              suffix={UNIT_INFO[unit].short}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setError(undefined);
              }}
            />
          )}
        </Field>
        <Facts>
          <Fact label="За обліком">{formatQuantity(state.expected, unit)}</Fact>
          <Fact label="Різниця">
            {"value" in parsed ? (
              <Difference expected={state.expected} counted={parsed.value} unit={unit} className="text-sm" />
            ) : (
              "–"
            )}
          </Fact>
        </Facts>
      </form>
    </ResponsiveDialog>
  );
}
