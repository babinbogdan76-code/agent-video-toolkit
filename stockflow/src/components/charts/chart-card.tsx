"use client";

import { ChartNoAxesCombined, RotateCw, Table2 } from "lucide-react";
import { type ComponentType, useEffect, useState, useSyncExternalStore } from "react";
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

/**
 * Бібліотека графіків важить більше за решту сторінки, тому вантажиться окремо й уже після головних чисел. next/dynamic тут
 * не годиться: якщо файл загубиться в мережі, він прибирає з екрана всю сторінку разом із числами.
 */
interface Library {
  TimeChart: ComponentType<TimeChartProps> | null;
  failed: boolean;
}
const NOT_LOADED: Library = { TimeChart: null, failed: false };
let library = NOT_LOADED;
let loading = false;
const cards = new Set<() => void>();

function change(next: Library): void {
  library = next;
  for (const update of cards) update();
}

function loadLibrary(): void {
  if (loading || library.TimeChart) return;
  loading = true;
  change(NOT_LOADED);
  void import("@/components/charts/time-chart")
    .then(
      ({ default: TimeChart }) => change({ TimeChart, failed: false }),
      () => change({ TimeChart: null, failed: true }),
    )
    .finally(() => {
      loading = false;
    });
}

function subscribe(update: () => void): () => void {
  cards.add(update);
  return () => cards.delete(update);
}

function LazyTimeChart(props: TimeChartProps) {
  const { TimeChart, failed } = useSyncExternalStore(
    subscribe,
    () => library,
    () => NOT_LOADED,
  );
  useEffect(loadLibrary, []);
  if (TimeChart) return <TimeChart {...props} />;
  if (!failed) return <Skeleton className="size-full rounded-xl" />;
  return (
    <div role="status" className="grid size-full place-content-center justify-items-center gap-3 text-center">
      <p className="text-xs text-pretty text-muted-foreground">Графік не завантажився. Ті самі числа є в таблиці.</p>
      <Button variant="outline" size="sm" onClick={loadLibrary}>
        <RotateCw /> Спробувати ще раз
      </Button>
    </div>
  );
}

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
              <LazyTimeChart points={points} series={series} kind={kind} label={title} />
            )}
          </div>
        </>
      )}
    </Section>
  );
}
