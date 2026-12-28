import { ChevronRight, CircleSlash, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { withParams } from "@/components/list/pagination";
import { dec } from "@/lib/decimal";
import { PRODUCTS_FORMS, formatCount, formatMoney, formatNumber, plural } from "@/lib/format";
import type { StockTotals } from "@/server/repositories/stock";
import { cn } from "@/lib/utils";

interface StockSummaryProps {
  totals: StockTotals;
  warehouse?: string;
  className?: string;
  /** Куди ведуть рядки про малі та нульові залишки. */
  pathname?: string;
}

/**
 * Скільки грошей лежить у товарі та скільки він може принести. Одна смуга: темна частина є собівартістю,
 * решта є націнкою, яку принесе продаж.
 */
export function StockSummary({ totals, warehouse, className, pathname = "/stock" }: StockSummaryProps) {
  const potential = dec(totals.potential);
  const cost = totals.cost === null ? null : dec(totals.cost);
  const share =
    cost && potential.greaterThan(0) ? Math.min(100, Math.max(0, cost.div(potential).times(100).toNumber())) : 0;
  const alerts = [
    {
      count: totals.low,
      stock: "low",
      text: plural(totals.low, ["товар закінчується", "товари закінчуються", "товарів закінчуються"]),
      icon: TriangleAlert,
      tone: "text-warning",
    },
    {
      count: totals.out,
      stock: "out",
      text: `${plural(totals.out, ["товару", "товарів", "товарів"])} немає в наявності`,
      icon: CircleSlash,
      tone: "text-destructive",
    },
  ].filter((alert) => alert.count > 0);

  return (
    <div className={cn("overflow-hidden rounded-2xl border bg-card", className)}>
      <div className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          {cost && (
            <p>
              <span className="block text-xs text-muted-foreground">Закупівельна вартість залишків</span>
              <span className="text-2xl font-display tabular-nums">{formatMoney(cost)}</span>
            </p>
          )}
          <p className={cn(cost && "sm:text-right")}>
            <span className="block text-xs text-muted-foreground">Потенційна виручка складу</span>
            <span className={cn("font-display tabular-nums", cost ? "text-xl" : "text-2xl")}>
              {formatMoney(potential)}
            </span>
          </p>
        </div>
        {cost && potential.greaterThan(0) && (
          <div aria-hidden className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
            <span className="bg-foreground" style={{ width: `${share}%` }} />
            <span className="flex-1 bg-input/60" />
          </div>
        )}
        <p className="mt-2 text-xs text-pretty text-muted-foreground">
          {formatCount(totals.products, PRODUCTS_FORMS)} у каталозі, {formatNumber(totals.units, { max: 0 })} од. на
          складі.{" "}
          {cost && potential.greaterThan(cost) && (
            <>
              Якщо продати все за поточними цінами, валовий прибуток буде{" "}
              <span className="whitespace-nowrap">{formatMoney(potential.minus(cost))}</span>.
            </>
          )}
        </p>
        {totals.withoutRate > 0 && (
          <p className="mt-2 text-xs text-warning">Частина цін у валюті без курсу, тому до суми вони не входять.</p>
        )}
      </div>
      {alerts.length > 0 && (
        <ul className="divide-y border-t sm:flex sm:divide-x sm:divide-y-0">
          {alerts.map(({ count, stock, text, icon: Icon, tone }) => (
            <li key={stock} className="flex-1">
              <Link
                href={withParams(pathname, { warehouse, stock })}
                className="flex min-h-12 items-center gap-2.5 px-4 py-2.5 text-sm transition-colors hover:bg-accent/60 focus-visible:-outline-offset-2 active:bg-accent"
              >
                <Icon aria-hidden className={cn("size-[1.125rem] shrink-0", tone)} />
                <span className="min-w-0 flex-1">
                  <b className="font-semibold tabular-nums">{formatNumber(count)}</b> {text}
                </span>
                <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
