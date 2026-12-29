import { ChevronDown } from "lucide-react";
import { Delta } from "@/components/delta";
import { figureWidth } from "@/components/figure";
import { dec } from "@/lib/decimal";
import { formatMoney, formatNumber } from "@/lib/format";
import type { DashboardData } from "@/server/services/dashboard";
import { cn } from "@/lib/utils";

type Report = NonNullable<DashboardData["current"]>;

interface Line {
  label: string;
  value: string;
  previous?: string;
  good?: "up" | "down";
  sign?: "−" | "=";
  /** Відправна сума та результат: їх читають насамперед. */
  main?: boolean;
}

const EXPLANATIONS: { label: string; text: string; finance?: boolean }[] = [
  { label: "Виручка", text: "Сума чеків після знижок мінус повернення, оформлені за цей період." },
  {
    label: "Собівартість",
    text: "Скільки коштував проданий товар на момент продажу. Товар, повернений на склад, віднято.",
    finance: true,
  },
  { label: "Валовий прибуток", text: "Виручка мінус собівартість.", finance: true },
  {
    label: "Витрати",
    text: "Операційні витрати разом зі списаннями та недостачами. Оплата товару постачальнику сюди не входить: її вже враховано в собівартості.",
    finance: true,
  },
  { label: "Чистий прибуток", text: "Валовий прибуток мінус витрати.", finance: true },
  { label: "Середній чек", text: "Сума чеків після знижок, поділена на їх кількість." },
];

/** Головні числа бізнесу записані як обчислення: видно не лише результат, а й звідки він узявся. */
export function ProfitSummary({
  current,
  previous,
  comparison,
}: {
  current: Report;
  previous: Report | null;
  comparison: string;
}) {
  const { profit } = current;
  const before = previous?.profit;
  const lines: Line[] = [
    { label: "Виручка", value: current.revenue, previous: previous?.revenue, main: true },
    ...(profit
      ? ([
          { label: "Собівартість", value: profit.cost, sign: "−" },
          { label: "Валовий прибуток", value: profit.gross, previous: before?.gross, sign: "=" },
          { label: "Витрати", value: profit.expenses, previous: before?.expenses, good: "down", sign: "−" },
          { label: "Чистий прибуток", value: profit.net, previous: before?.net, sign: "=", main: true },
        ] satisfies Line[])
      : []),
  ];
  const counts = [
    {
      label: "Продажів",
      value: formatNumber(current.salesCount, { max: 0 }),
      delta: previous && <Delta current={current.salesCount} previous={previous.salesCount} />,
    },
    {
      label: "Середній чек",
      value: current.averageCheck === null ? "–" : formatMoney(dec(current.averageCheck).toDecimalPlaces(0)),
      delta: previous?.averageCheck && current.averageCheck && (
        <Delta current={current.averageCheck} previous={previous.averageCheck} />
      ),
    },
    {
      label: "Повернень",
      value: formatNumber(current.returnsCount, { max: 0 }),
      delta: previous && <Delta current={current.returnsCount} previous={previous.returnsCount} good="down" />,
    },
  ];

  return (
    <section aria-label="Показники за період" className="overflow-hidden rounded-2xl border bg-card">
      <dl
        className={cn("px-4", profit && "xl:grid xl:grid-cols-5 xl:px-0")}
        style={figureWidth(...lines.map((line) => formatMoney(line.value)))}
      >
        {lines.map((line, index) => (
          <div
            key={line.label}
            className={cn(
              "@container relative flex min-h-13 flex-wrap items-center gap-x-2 py-2.5",
              index > 0 && "border-t xl:border-t-0 xl:border-l",
              profit && "xl:grid xl:content-start xl:gap-0 xl:px-5 xl:py-4",
            )}
          >
            <dt
              className={cn(
                "flex flex-word items-center gap-2 xl:w-auto",
                line.main ? "font-semibold" : "text-muted-foreground",
                "xl:font-normal xl:text-muted-foreground",
              )}
            >
              {line.sign && (
                <span
                  aria-hidden
                  className="w-3.5 shrink-0 text-center text-lg font-normal text-muted-foreground xl:absolute xl:top-1/2 xl:-left-3 xl:grid xl:size-6 xl:-translate-y-1/2 xl:place-items-center xl:rounded-full xl:border xl:bg-card xl:text-sm"
                >
                  {line.sign}
                </span>
              )}
              {line.label}
            </dt>
            <dd className="ml-auto flex flex-col items-end xl:mt-0.5 xl:ml-0 xl:items-start">
              <span
                className={cn(
                  "whitespace-nowrap tabular-nums",
                  line.main
                    ? "text-2xl font-display xl:fit-xl 2xl:fit-2xl"
                    : "text-base font-medium xl:fit-xl xl:font-display",
                  dec(line.value).isNegative() && "text-destructive",
                )}
              >
                {formatMoney(line.value)}
              </span>
              {line.previous !== undefined && <Delta current={line.value} previous={line.previous} good={line.good} />}
            </dd>
          </div>
        ))}
      </dl>
      <dl className="grid grid-cols-[1fr_1.25fr_1fr] divide-x border-t xl:grid-cols-3">
        {counts.map((item) => (
          <div key={item.label} className="px-2.5 py-3 first:pl-4 min-[360px]:px-3.5 xl:px-5 xl:first:pl-5">
            <dt className="text-xs text-muted-foreground">{item.label}</dt>
            <dd className="mt-0.5">
              {/* Стовпець не вужчий за підпис і відсоток, а довга сума зменшується під те місце, що лишилося. */}
              <span className="@container flex h-6 items-end">
                <span
                  style={figureWidth(item.value)}
                  className="fit-base font-semibold tabular-nums min-[360px]:fit-lg"
                >
                  {item.value}
                </span>
              </span>
              {item.delta}
            </dd>
          </div>
        ))}
      </dl>
      <details className="group border-t">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-xs text-muted-foreground xl:px-5 [&::-webkit-details-marker]:hidden">
          <span>{comparison}</span>
          <span className="flex shrink-0 items-center gap-1 font-medium text-foreground">
            Як рахується <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180" />
          </span>
        </summary>
        <dl className="grid gap-3 px-4 pt-1 pb-4 md:grid-cols-2 md:gap-x-8 xl:px-5">
          {EXPLANATIONS.filter((item) => profit || !item.finance).map((item) => (
            <div key={item.label}>
              <dt className="text-xs font-medium">{item.label}</dt>
              <dd className="text-xs text-pretty text-muted-foreground">{item.text}</dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}
