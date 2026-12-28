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

/** Готує ряд для графіка. Майбутні години й дні лишаються порожніми, інакше лінія падала б до нуля. */
export function chartPoints(
  rows: readonly SeriesRow[],
  period: Pick<Period, "granularity">,
  timezone: string,
  now: Date = new Date(),
): ChartPoint[] {
  const current = currentBucket(period.granularity, timezone, now);
  return rows.map(({ bucket, revenue, grossProfit, netProfit, sales }) => ({
    bucket,
    label: bucketLabel(bucket, period.granularity),
    title: bucketTitle(bucket, period.granularity),
    values:
      bucket > current
        ? { revenue: null, grossProfit: null, netProfit: null, sales: null }
        : { revenue, grossProfit, netProfit, sales: String(sales) },
  }));
}
