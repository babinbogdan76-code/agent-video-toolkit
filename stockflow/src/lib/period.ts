import { TZDate } from "@date-fns/tz";
import { addDays, addMonths, differenceInCalendarDays, startOfDay, startOfMonth } from "date-fns";

export const PERIODS = [
  { key: "today", label: "Сьогодні" },
  { key: "yesterday", label: "Вчора" },
  { key: "7d", label: "7 днів" },
  { key: "30d", label: "30 днів" },
  { key: "month", label: "Цей місяць" },
  { key: "lastMonth", label: "Минулий місяць" },
  { key: "custom", label: "Довільний період" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];

export interface Range {
  /** Момент початку (включно) і кінця (не включно). */
  start: Date;
  end: Date;
  /** Ті самі межі як календарні дні організації, обидва включно. */
  from: string;
  to: string;
}

export interface Period extends Range {
  key: PeriodKey;
  label: string;
  /** Попередній аналогічний період. Для незавершеного періоду береться така сама його частина. */
  previous: Range;
  granularity: "hour" | "day" | "month";
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 3660;

const iso = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

function parseDay(value: string | undefined, timezone: string): TZDate | null {
  if (!value || !DAY.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const date = new TZDate(year, month - 1, day, timezone);
  return iso(date) === value && year >= 2000 && year <= 2100 ? date : null;
}

const range = (start: Date, end: Date, timezone: string): Range => ({
  start: new Date(start.getTime()),
  end: new Date(end.getTime()),
  from: iso(new TZDate(start.getTime(), timezone)),
  to: iso(new TZDate(Math.max(start.getTime(), end.getTime() - 1), timezone)),
});

export function resolvePeriod(
  query: { period?: string; from?: string; to?: string },
  timezone: string,
  now: Date = new Date(),
  fallback: PeriodKey = "30d",
): Period {
  const current = new TZDate(now.getTime(), timezone);
  const today = startOfDay(current);
  const tomorrow = addDays(today, 1);

  const build = (key: PeriodKey, start: Date, end: Date, previousStart: Date, label?: string): Period => {
    const wholeDays = Math.max(1, differenceInCalendarDays(end, start));
    // Незавершений період порівнюється з такою самою частиною попереднього, інакше перше число завжди було б «падінням».
    const elapsedEnd = end.getTime() > now.getTime() && start.getTime() <= now.getTime() ? now : end;
    const elapsed = elapsedEnd.getTime() - start.getTime();
    const previousEnd =
      elapsedEnd === end ? shiftEnd(key, start, end, previousStart) : new Date(previousStart.getTime() + elapsed);
    return {
      key,
      label: label ?? PERIODS.find((p) => p.key === key)!.label,
      ...range(start, end, timezone),
      previous: range(previousStart, previousEnd.getTime() > start.getTime() ? start : previousEnd, timezone),
      granularity: wholeDays <= 1 ? "hour" : wholeDays <= 92 ? "day" : "month",
    };
  };

  const from = parseDay(query.from, timezone);
  const to = parseDay(query.to, timezone);
  if (query.period === "custom" && from && to) {
    const [first, last] = from <= to ? [from, to] : [to, from];
    const limited = differenceInCalendarDays(last, first) > MAX_DAYS ? addDays(first, MAX_DAYS) : last;
    const end = addDays(limited, 1);
    return build("custom", first, end, addDays(first, -differenceInCalendarDays(end, first)));
  }

  const key = PERIODS.some((p) => p.key === query.period && p.key !== "custom")
    ? (query.period as PeriodKey)
    : fallback;
  switch (key) {
    case "today":
      return build(key, today, tomorrow, addDays(today, -1));
    case "yesterday":
      return build(key, addDays(today, -1), today, addDays(today, -2));
    case "7d":
      return build(key, addDays(today, -6), tomorrow, addDays(today, -13));
    case "month":
      return build(
        key,
        startOfMonth(current),
        startOfMonth(addMonths(current, 1)),
        startOfMonth(addMonths(current, -1)),
      );
    case "lastMonth":
      return build(
        key,
        startOfMonth(addMonths(current, -1)),
        startOfMonth(current),
        startOfMonth(addMonths(current, -2)),
      );
    default:
      return build("30d", addDays(today, -29), tomorrow, addDays(today, -59));
  }
}

const shiftEnd = (key: PeriodKey, start: Date, end: Date, previousStart: Date): Date =>
  key === "lastMonth" || key === "month" ? start : addDays(previousStart, differenceInCalendarDays(end, start));

/** Проміжок, який триває зараз. Пізніші ще не настали, тому нулів за них на графіку бути не повинно. */
export function currentBucket(granularity: Period["granularity"], timezone: string, now: Date = new Date()): string {
  const local = new TZDate(now.getTime(), timezone);
  if (granularity === "hour") return `${iso(local)}T${String(local.getHours()).padStart(2, "0")}`;
  return granularity === "month" ? iso(local).slice(0, 7) : iso(local);
}

/** Усі проміжки періоду для осі графіка, щоб дні без продажів теж було видно. */
export function buckets(period: Period, timezone: string): string[] {
  const out: string[] = [];
  if (period.granularity === "hour")
    return Array.from({ length: 24 }, (_, hour) => `${period.from}T${String(hour).padStart(2, "0")}`);
  let cursor: Date = new TZDate(period.start.getTime(), timezone);
  if (period.granularity === "month") cursor = startOfMonth(cursor);
  while (cursor.getTime() < period.end.getTime() && out.length < 400) {
    out.push(period.granularity === "month" ? iso(cursor).slice(0, 7) : iso(cursor));
    cursor = period.granularity === "month" ? addMonths(cursor, 1) : addDays(cursor, 1);
  }
  return out;
}
