"use client";

import type { PUT } from "@/app/api/settings/notifications/route";
import { NumberField, SelectField, SwitchField } from "@/components/form/fields";
import { Section } from "@/components/layout/page";
import { SettingsForm } from "@/features/settings/settings-form";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { REMINDER_LABELS } from "@/lib/labels";
import { type NotificationSettingsInput, notificationSettingsSchema } from "@/lib/schemas/settings";

const TYPES = [
  {
    name: "notifyOutOfStock",
    label: "Товар закінчився",
    hint: "Залишок на всіх складах разом став нульовим або від'ємним",
  },
  {
    name: "notifyLowStock",
    label: "Низький залишок",
    hint: "Залишок опустився до мінімального, вказаного в картці товару",
  },
  {
    name: "notifySlowMoving",
    label: "Товар довго не продається",
    hint: "Є на складі, але продажів давно немає. Коли таких товарів багато, прийде одне спільне сповіщення",
  },
  { name: "notifyPurchases", label: "Закупівлю отримано", hint: undefined },
  { name: "notifyInventory", label: "Інвентаризацію завершено", hint: undefined },
  { name: "notifyFailures", label: "Помилки операцій", hint: "Важлива дія не виконалася через збій сервера" },
  { name: "notifySystem", label: "Системні події", hint: "Наприклад, зміна методу собівартості" },
] as const;

export function NotificationSettings({ values }: { values: NotificationSettingsInput }) {
  const form = useSchemaForm(notificationSettingsSchema, values);
  const action = useAction<typeof PUT>("PUT", "/api/settings/notifications", {
    success: "Налаштування збережено",
    onSuccess: () => form.reset(form.getValues()),
    onProblem: (error) => applyFieldErrors(form, error),
  });
  return (
    <SettingsForm form={form} action={action} onSubmit={(input) => void action.run(input)}>
      <Section title="Про що повідомляти" flush>
        <div className="divide-y *:px-4">
          {TYPES.map(({ name, label, hint }) => (
            <SwitchField key={name} form={form} name={name} label={label} hint={hint} />
          ))}
        </div>
      </Section>
      <Section title="Як часто">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            form={form}
            name="reminderFrequency"
            label="Поки проблему не вирішено"
            hint="Стосується залишків і товарів, що довго не продаються."
          >
            {Object.entries(REMINDER_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectField>
          <NumberField
            form={form}
            name="slowMovingDays"
            label="«Довго не продається» означає"
            inputMode="numeric"
            suffix="днів"
          />
        </div>
      </Section>
    </SettingsForm>
  );
}
