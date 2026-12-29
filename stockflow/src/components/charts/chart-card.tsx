"use client";

import { ChartNoAxesCombined, Table2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import type { TimeChartProps } from "@/components/charts/time-chart";
import {
  type ChartPoint,
  RUNNING_OPACITY,
  SERIES,
  type SeriesKey,
  formatSeriesValue,
} from "@/components/charts/series";
import { Section } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

// Бібліотека графіків важить більше за решту сторінки, тому вантажиться окремо й уже після головних чисел.
const TimeChart = dynamic(() => import("@/components/charts/time-chart"), {
  ssr: false,
  loading: () => <Skeleton className="size-full rounded-xl" />,
});

interface ChartCardProps extends Omit<TimeChartProps, "label"> {
  title: string;
  /** Що показати, коли за період немає жодного значення. */
  empty: string;
  className?: string;
}

function ChartTable({
  points,
  series,
  caption,
}: {
  points: ChartPoint[];
  series: readonly SeriesKey[];
  caption: string;
}) {
  const rows = points.filter((point) => series.some((key) => point.values[key] !== null));
  return (
    <div role="region" aria-label={caption} tabIndex={0} className="h-full overflow-y-auto rounded-xl border">
      <table className="w-full text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-card">
          <tr className="border-b">
            <th scope="col" className="px-3 py-2 text-left font-medium text-muted-foreground">
              Час
            </th>
            {series.map((key) => (
              <th key={key} scope="col" className="px-3 py-2 text-right font-medium text-muted-foreground">
                {SERIES[key].label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((point) => (
            <tr key={point.bucket}>
              <th scope="row" className="px-3 py-1.5 text-left font-normal whitespace-nowrap">
                {point.label}
                {point.running && <span className="block text-muted-foreground">{point.running}</span>}
              </th>
              {series.map((key) => (
                <td key={key} className="px-3 py-1.5 text-right whitespace-nowrap tabular-nums">
                  {formatSeriesValue(key, point.values[key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Графік із назвою, легендою і тими самими числами у вигляді таблиці. */
export function ChartCard({ title, points, series, kind, empty, className }: ChartCardProps) {
  const [table, setTable] = useState(false);
  const running = points.find((point) => point.running)?.running;
  const blank = points.every((point) =>
    series.every((key) => point.values[key] === null || Number(point.values[key]) === 0),
  );
  return (
    <Section
      title={title}
      className={className}
      actions={
        !blank && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`${table ? "Графік" : "Таблиця"}: ${title}`}
            onClick={() => setTable(!table)}
          >
            {table ? <ChartNoAxesCombined /> : <Table2 />} {table ? "Графік" : "Таблиця"}
          </Button>
        )
      }
    >
      {blank ? (
        <p className="grid min-h-28 place-items-center text-center text-xs text-pretty text-muted-foreground">
          {empty}
        </p>
      ) : (
        <>
          {(series.length > 1 || running) && (
            <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground *:flex *:items-center *:gap-1.5">
              {series.length > 1 &&
                series.map((key) => (
                  <li key={key}>
                    <span aria-hidden className="h-0.5 w-3.5 rounded-full" style={{ background: SERIES[key].color }} />
                    {SERIES[key].label}
                  </li>
                ))}
              {running && (
                <li>
                  {kind === "line" ? (
                    <span aria-hidden className="w-3.5 border-t-2 border-dashed border-current" />
                  ) : (
                    <span
                      aria-hidden
                      className="h-3 w-2 rounded-t-[3px]"
                      style={{ background: SERIES[series[0]!].color, opacity: RUNNING_OPACITY }}
                    />
                  )}
                  {running}
                </li>
              )}
            </ul>
          )}
          <div className="h-52 lg:h-60">
            {table ? (
              <ChartTable points={points} series={series} caption={title} />
            ) : (
              <TimeChart points={points} series={series} kind={kind} label={title} />
            )}
          </div>
        </>
      )}
    </Section>
  );
}
