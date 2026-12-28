"use client";

import type { PUT } from "@/app/api/settings/rates/route";
import { NumberField } from "@/components/form/fields";
import { Section } from "@/components/layout/page";
import { SettingsForm } from "@/features/settings/settings-form";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { CURRENCY_NAMES } from "@/lib/labels";
import { ratesSchema } from "@/lib/schemas/settings";

const FOREIGN = ["USD", "EUR", "CNY"] as const;
type Foreign = (typeof FOREIGN)[number];

export function RatesForm({ rates }: { rates: Record<Foreign, { rate: string; updated: string | null }> }) {
  const form = useSchemaForm(ratesSchema, { USD: rates.USD.rate, EUR: rates.EUR.rate, CNY: rates.CNY.rate });
  const action = useAction<typeof PUT>("PUT", "/api/settings/rates", {
    success: "Курси оновлено",
    onSuccess: () => form.reset(form.getValues()),
    onProblem: (error) => applyFieldErrors(form, error),
  });
  return (
    <SettingsForm form={form} action={action} onSubmit={(input) => void action.run(input)}>
      <Section>
        <div className="grid gap-4 sm:grid-cols-3">
          {FOREIGN.map((code) => (
            <NumberField
              key={code}
              form={form}
              name={code}
              label={`${CURRENCY_NAMES[code]}, 1 ${code}`}
              suffix="₴"
              placeholder="Не вказано"
              hint={
                rates[code].updated ? `Оновлено ${rates[code].updated}` : "Без курсу ціни в цій валюті не перерахувати"
              }
            />
          ))}
        </div>
      </Section>
      <p className="px-1 text-xs text-pretty text-muted-foreground">
        За цими курсами ціни товарів у валюті перераховуються в гривню, вони ж підставляються в нову закупівлю.
        Проведені продажі та закупівлі не зміняться: кожен документ пам&apos;ятає свій курс.
      </p>
    </SettingsForm>
  );
}
