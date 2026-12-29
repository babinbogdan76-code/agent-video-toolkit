import type { ChartPoint } from "@/components/charts/series";
import { bucketLabel, bucketTitle } from "@/lib/format";
import { type Period, currentBucket } from "@/lib/period";

interface SeriesRow {
  bucket: string;
  revenue: string;
  grossProfit: string | null;
  netProfit: string | null;
  sales: number;
}

const RUNNING = { hour: "година ще триває", day: "день ще триває", month: "місяць ще триває" } as const;

/**
 * Готує ряд для графіка. Майбутні години й дні лишаються порожніми, інакше лінія падала б до нуля.
 * Поточний проміжок позначено окремо: вранці сьогоднішня виручка завжди менша за вчорашню, і це не спад.
 */
export function chartPoints(
  rows: readonly SeriesRow[],
  period: Pick<Period, "granularity" | "end">,
  timezone: string,
  now: Date = new Date(),
): ChartPoint[] {
  const current = currentBucket(period.granularity, timezone, now);
  const running = period.end.getTime() > now.getTime() ? RUNNING[period.granularity] : null;
  return rows.map(({ bucket, revenue, grossProfit, netProfit, sales }) => ({
    bucket,
    label: bucketLabel(bucket, period.granularity),
    title: bucketTitle(bucket, period.granularity),
    running: bucket === current ? running : null,
    values:
      bucket > current
        ? { revenue: null, grossProfit: null, netProfit: null, sales: null }
        : { revenue, grossProfit, netProfit, sales: String(sales) },
  }));
}
