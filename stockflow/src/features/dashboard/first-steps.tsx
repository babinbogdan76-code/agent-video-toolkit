import { Check, ChevronRight } from "lucide-react";
import Link from "next/link";
import { Section } from "@/components/layout/page";
import type { PermissionKey } from "@/lib/permissions";
import type { SetupState } from "@/server/services/dashboard";
import { cn } from "@/lib/utils";

/** Порядок першого запуску. Позначки ставить сама система, коли крок справді зроблено. */
export function FirstSteps({ setup, permissions }: { setup: SetupState; permissions: ReadonlySet<PermissionKey> }) {
  const steps = [
    {
      done: setup.products,
      title: "Додайте товари",
      text: "По одному або всі разом із таблиці Excel чи CSV.",
      href: permissions.has("data.import") ? "/data" : "/products?add=1",
      action: permissions.has("data.import") ? "Імпортувати" : "Додати",
      needs: "products.manage",
    },
    {
      done: setup.stock,
      title: "Запишіть залишки",
      text: "Оприбуткуйте наявний товар або оформіть закупівлю та отримайте її.",
      href: "/stock/operation?type=RECEIPT",
      action: "Оприбуткувати",
      needs: "stock.adjust",
    },
    {
      done: setup.sales,
      title: "Проведіть перший продаж",
      text: "Після нього тут з'являться виручка, прибуток і графіки.",
      href: "/sale",
      action: "Продати",
      needs: "sales.create",
    },
  ] as const;
  const next = steps.findIndex((step) => !step.done);
  return (
    <Section title="Перші кроки" flush>
      <ol className="divide-y">
        {steps.map((step, index) => (
          <li key={step.title}>
            <Link
              href={permissions.has(step.needs) ? step.href : "/"}
              className="flex min-h-16 items-center gap-3.5 px-4 py-3 transition-colors hover:bg-accent/60 active:bg-accent"
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold tabular-nums",
                  step.done
                    ? "bg-success-soft text-success"
                    : index === next
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary",
                )}
              >
                {step.done ? <Check className="size-4" strokeWidth={3} /> : index + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {step.title}
                  {step.done && <span className="sr-only">, зроблено</span>}
                </span>
                <span className="block text-xs text-pretty text-muted-foreground">{step.text}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1 text-xs font-medium">
                {!step.done && step.action}
                <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </Section>
  );
}
