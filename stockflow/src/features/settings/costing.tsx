"use client";

import { useState } from "react";
import type { POST } from "@/app/api/settings/costing/route";
import { Notice } from "@/components/feedback/notice";
import { TextField } from "@/components/form/fields";
import { FormDialog } from "@/components/form/form-dialog";
import { Section } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { costingMethodSchema } from "@/lib/schemas/settings";

const METHODS = {
  WEIGHTED_AVERAGE: {
    name: "Середньозважена",
    text: "Усі одиниці товару на складі мають одну середню ціну. Кожне надходження її перераховує.",
    example: "Купили 10 шт. по 100 ₴, потім 10 шт. по 120 ₴. Собівартість кожної одиниці: 110 ₴.",
  },
  FIFO: {
    name: "FIFO",
    text: "Першими продаються одиниці, які надійшли раніше, кожна за своєю ціною закупівлі.",
    example:
      "Купили 10 шт. по 100 ₴, потім 10 шт. по 120 ₴. Перші 10 продажів матимуть собівартість 100 ₴, наступні 120 ₴.",
  },
} as const;
type Method = keyof typeof METHODS;

export function CostingMethod({ method, changed, owner }: { method: Method; changed: string | null; owner: boolean }) {
  const [open, setOpen] = useState(false);
  const other: Method = method === "FIFO" ? "WEIGHTED_AVERAGE" : "FIFO";
  return (
    <div className="grid gap-5 lg:max-w-2xl">
      <Section flush>
        <ul className="divide-y">
          {(Object.keys(METHODS) as Method[]).map((key) => (
            <li key={key} className="px-4 py-3.5">
              <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-semibold">{METHODS[key].name}</span>
                {key === method && <Badge variant="success">Використовується</Badge>}
              </p>
              <p className="mt-1 text-sm text-pretty">{METHODS[key].text}</p>
              <p className="mt-1 text-xs text-pretty text-muted-foreground">{METHODS[key].example}</p>
            </li>
          ))}
        </ul>
      </Section>
      <p className="px-1 text-xs text-pretty text-muted-foreground">
        {changed ? `Метод востаннє змінено ${changed}. ` : ""}
        Собівартість проданого товару записується в момент продажу і більше не змінюється.
      </p>
      {owner ? (
        <Button variant="outline" className="justify-self-start" onClick={() => setOpen(true)}>
          Перейти на «{METHODS[other].name}»
        </Button>
      ) : (
        <Notice>Змінити метод може лише власник організації.</Notice>
      )}
      {open && <SwitchDialog method={other} onClose={() => setOpen(false)} />}
    </div>
  );
}

function SwitchDialog({ method, onClose }: { method: Method; onClose: () => void }) {
  const form = useSchemaForm(costingMethodSchema, { method, confirmation: "" });
  const action = useAction<typeof POST>("POST", "/api/settings/costing", {
    success: `Тепер собівартість рахується методом «${METHODS[method].name}»`,
    onSuccess: onClose,
    onProblem: (error) => applyFieldErrors(form, error),
    timeoutMs: 150_000,
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Перейти на «${METHODS[method].name}»?`}
      form={form}
      action={action}
      submitLabel="Змінити метод"
      submitVariant="destructive"
      onSubmit={(values) => void action.run(values)}
    >
      <ul className="grid list-disc gap-1.5 pl-5 text-sm text-pretty">
        <li>Проведені продажі та їхній прибуток не зміняться.</li>
        <li>
          {method === "FIFO"
            ? "Поточний залишок кожного товару стане однією партією за своєю середньою ціною."
            : "Партії об'єднаються, а загальна вартість залишку кожного товару лишиться такою самою."}
        </li>
        <li>
          Прибуток наступних продажів рахуватиметься вже по-новому, тому періоди до і після зміни складніше порівнювати.
        </li>
        <li>Поки триває зміна, продажі та складські операції почекають кілька секунд.</li>
      </ul>
      <TextField
        form={form}
        name="confirmation"
        label="Введіть слово ЗМІНИТИ"
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
      />
    </FormDialog>
  );
}
