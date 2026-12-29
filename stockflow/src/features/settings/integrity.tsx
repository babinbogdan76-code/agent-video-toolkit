"use client";

import { CircleAlert, CircleCheck } from "lucide-react";
import { useState } from "react";
import type { GET, POST } from "@/app/api/settings/integrity/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { Notice } from "@/components/feedback/notice";
import { Section } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { POSITIONS_FORMS, formatCount, formatNumber, formatTime, inputNumber } from "@/lib/format";
import type { IntegrityReport } from "@/server/services/settings";
import { cn } from "@/lib/utils";

export function IntegrityCheck({ owner, timezone }: { owner: boolean; timezone: string }) {
  const [report, setReport] = useState<IntegrityReport | null>(null);
  const check = useAction<typeof GET>("GET", "/api/settings/integrity", {
    refresh: false,
    onSuccess: setReport,
    timeoutMs: 90_000,
  });
  const checks = report && [
    {
      label: "Залишки дорівнюють сумі рухів у журналі",
      scope: `${formatNumber(report.counts.movements)} рухів, ${formatNumber(report.counts.balances)} залишків`,
      problems: report.stock.length,
    },
    { label: "Партії FIFO відповідають залишкам", scope: null, problems: report.layers },
    {
      label: "Підсумки чеків дорівнюють сумі їхніх рядків",
      scope: `${formatNumber(report.counts.sales)} чеків`,
      problems: report.saleTotals,
    },
    { label: "Кожен чек оплачено рівно на його суму", scope: null, problems: report.salePayments },
    { label: "Повернуті гроші дорівнюють сумі повернень", scope: null, problems: report.returnPayments },
  ];
  const healthy = checks?.every((item) => item.problems === 0);

  return (
    <div className="grid gap-5 lg:max-w-3xl">
      <Section>
        <p className="text-sm text-pretty">
          Перевірка звіряє залишки з журналом рухів, а чеки з їхніми рядками та оплатами. Вона нічого не змінює.
          Запускайте її після відновлення з резервної копії або коли цифри викликають сумнів.
        </p>
        <Button
          className="mt-4"
          variant={report ? "outline" : "default"}
          pending={check.pending}
          onClick={() => void check.run()}
        >
          {report ? "Перевірити ще раз" : "Перевірити облік"}
        </Button>
      </Section>

      {report && checks && (
        <Section
          title={healthy ? "Розбіжностей немає" : "Знайдено розбіжності"}
          description={`Перевірено о ${formatTime(report.checkedAt, timezone)}`}
          flush
        >
          <ul className="divide-y">
            {checks.map((item) => {
              const Icon = item.problems === 0 ? CircleCheck : CircleAlert;
              return (
                <li key={item.label} className="flex items-start gap-3 px-4 py-3">
                  <Icon
                    aria-hidden
                    className={cn("mt-px size-5 shrink-0", item.problems === 0 ? "text-success" : "text-destructive")}
                  />
                  <span className="min-w-0 flex-1 text-sm">
                    {item.label}
                    {item.scope && (
                      <span className="block text-xs text-muted-foreground tabular-nums">{item.scope}</span>
                    )}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-sm font-medium",
                      item.problems === 0 ? "text-success" : "text-destructive",
                    )}
                  >
                    {item.problems === 0 ? "збігається" : `розбіжностей: ${item.problems}`}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {report && report.stock.length > 0 && (
        <Section title="Залишки, що не збігаються" flush>
          <ul className="divide-y">
            {report.stock.slice(0, 100).map((item) => (
              <li key={`${item.warehouse_id}${item.variant_id}`} className="px-4 py-3 text-sm">
                <p className="font-medium">{item.name}</p>
                <p className="text-xs text-muted-foreground">
                  {item.sku}, {item.warehouse}
                </p>
                <p className="mt-1 tabular-nums">
                  Залишок {inputNumber(item.balance_quantity)}, за журналом {inputNumber(item.journal_quantity)}
                </p>
              </li>
            ))}
          </ul>
          <div className="border-t p-4">
            {owner ? (
              <ConfirmAction<typeof POST>
                method="POST"
                url="/api/settings/integrity"
                title="Відновити залишки з журналу?"
                description={`Залишки ${formatCount(report.stock.length, ["позиції", "позицій", "позицій"])} буде перераховано за журналом рухів. Сам журнал не зміниться, а дію буде записано в журнал дій.`}
                confirmLabel="Відновити"
                success={(result) => `Відновлено: ${formatCount(result.fixed, POSITIONS_FORMS)}`}
                onSuccess={() => void check.run()}
                trigger={<Button>Відновити залишки з журналу</Button>}
              />
            ) : (
              <Notice>Відновити залишки може власник організації.</Notice>
            )}
          </div>
        </Section>
      )}
      {report &&
        (report.saleTotals > 0 || report.salePayments > 0 || report.returnPayments > 0 || report.layers > 0) && (
          <Notice kind="danger" title="Потрібна увага розробника">
            Такі розбіжності не виникають під час звичайної роботи. Не змінюйте дані вручну: збережіть резервну копію
            бази та передайте цей результат тому, хто обслуговує застосунок.
          </Notice>
        )}
    </div>
  );
}
