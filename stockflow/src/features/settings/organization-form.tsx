"use client";

import type { PUT } from "@/app/api/settings/organization/route";
import { SelectField, SwitchField, SwitchRow, TextField } from "@/components/form/fields";
import { Fact, Facts, Section } from "@/components/layout/page";
import { SettingsForm } from "@/features/settings/settings-form";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { organizationSettingsSchema } from "@/lib/schemas/settings";
import { COMMON_TIMEZONES } from "@/lib/timezones";

interface OrganizationFormProps {
  values: { name: string; timezone: string; allowNegativeStock: boolean };
  /** Готує сервер: перелік поясів у браузері може бути іншим. */
  timezones: string[];
  owner: boolean;
}

const NEGATIVE_LABEL = "Продаж без залишку";
const NEGATIVE_HINT =
  "Чек можна провести, навіть якщо за обліком товару немає. Залишок стане від'ємним, а собівартість уточниться, коли товар надійде.";

export function OrganizationForm({ values, timezones, owner }: OrganizationFormProps) {
  const form = useSchemaForm(organizationSettingsSchema, values);
  const action = useAction<typeof PUT>("PUT", "/api/settings/organization", {
    success: "Налаштування збережено",
    onSuccess: () => form.reset(form.getValues()),
    onProblem: (error) => applyFieldErrors(form, error),
  });
  const listed = COMMON_TIMEZONES.some(([zone]) => zone === values.timezone) || timezones.includes(values.timezone);

  return (
    <SettingsForm form={form} action={action} onSubmit={(input) => void action.run(input)}>
      <Section>
        <div className="grid gap-4">
          <TextField form={form} name="name" label="Назва" autoComplete="organization" />
          <SelectField
            form={form}
            name="timezone"
            label="Часовий пояс"
            hint="За ним рахується початок дня у звітах, чеках і журналах."
          >
            <optgroup label="Найчастіші">
              {COMMON_TIMEZONES.map(([zone, name]) => (
                <option key={zone} value={zone}>
                  {name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Усі">
              {[...(listed ? [] : [values.timezone]), ...timezones].map((zone) => (
                <option key={zone} value={zone}>
                  {zone.replaceAll("_", " ")}
                </option>
              ))}
            </optgroup>
          </SelectField>
          <Facts>
            <Fact label="Валюта обліку" hint="Змінити не можна: у ній рахуються собівартість і прибуток">
              <span className="whitespace-nowrap">UAH, гривня</span>
            </Fact>
          </Facts>
        </div>
      </Section>
      <Section title="Залишки">
        {owner ? (
          <SwitchField
            form={form}
            name="allowNegativeStock"
            label={NEGATIVE_LABEL}
            hint={NEGATIVE_HINT}
            className="-my-2.5"
          />
        ) : (
          <SwitchRow
            label={NEGATIVE_LABEL}
            hint="Змінює лише власник організації."
            checked={values.allowNegativeStock}
            onCheckedChange={() => undefined}
            disabled
            className="-my-2.5"
          />
        )}
      </Section>
    </SettingsForm>
  );
}
