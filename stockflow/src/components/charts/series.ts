import { formatMoney, formatNumber } from "@/lib/format";

/** Колір закріплено за показником, а не за місцем у списку: виручка всюди синя, валовий прибуток зелений. */
export const SERIES = {
  revenue: { label: "Виручка", color: "var(--chart-1)", format: "money" },
  grossProfit: { label: "Валовий прибуток", color: "var(--chart-2)", format: "money" },
  netProfit: { label: "Чистий прибуток", color: "var(--chart-3)", format: "money" },
  sales: { label: "Кількість чеків", color: "var(--foreground)", format: "count" },
} as const;
export type SeriesKey = keyof typeof SERIES;

/** Блідіший стовпець проміжку, який ще триває. Контраст із карткою лишається понад 3:1 в обох темах. */
export const RUNNING_OPACITY = 0.55;

export interface ChartPoint {
  bucket: string;
  /** Підпис на осі та повна назва для підказки й таблиці. */
  label: string;
  title: string;
  /** «день ще триває» для проміжку, який не закінчився: його значення неповне і росте до кінця дня. */
  running: string | null;
  /** Точні значення рядками. null означає, що цей час ще не настав. */
  values: Record<SeriesKey, string | null>;
}

export const formatSeriesValue = (key: SeriesKey, value: string | null): string =>
  SERIES[key].format === "money" ? formatMoney(value) : formatNumber(value, { max: 0 });
