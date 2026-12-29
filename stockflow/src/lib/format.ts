import { type Numeric, dec } from "@/lib/decimal";
import type { Currency } from "@/lib/domain/currency";
import { UNIT_INFO, type Unit } from "@/lib/units";

/**
 * Форматування чисел і дат українською. Написане вручну, а не через Intl: Node і Safari ставлять різні
 * пробіли між розрядами, і сторінка з сервера відрізнялася б від тієї, яку оживляє браузер.
 */
const NBSP = "\u00a0";
const MINUS = "\u2212";
const NO_VALUE = "\u2013";

export const CURRENCY_SYMBOL: Record<Currency, string> = { UAH: "₴", USD: "$", EUR: "€", CNY: "¥" };

export function formatNumber(
  value: Numeric | null | undefined,
  options: { min?: number; max?: number; sign?: boolean } = {},
): string {
  if (value === null || value === undefined) return NO_VALUE;
  const { min = 0, max = 2, sign = false } = options;
  const number = dec(value).toDecimalPlaces(max);
  const [whole = "0", fraction = ""] = number.abs().toFixed(max).split(".");
  let digits = fraction;
  while (digits.length > min && digits.endsWith("0")) digits = digits.slice(0, -1);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const prefix = number.isZero() ? "" : number.isNegative() ? MINUS : sign ? "+" : "";
  return `${prefix}${grouped}${digits ? `,${digits}` : ""}`;
}

/** 1 234,50 ₴. Копійки показуються завжди, коли вони є, і ховаються для цілих сум. */
export function formatMoney(
  value: Numeric | null | undefined,
  currency: Currency = "UAH",
  options: { exact?: boolean; sign?: boolean } = {},
): string {
  if (value === null || value === undefined) return NO_VALUE;
  const number = dec(value).toDecimalPlaces(2);
  const text = formatNumber(number, { min: options.exact || !number.isInteger() ? 2 : 0, max: 2, sign: options.sign });
  return `${text}${NBSP}${CURRENCY_SYMBOL[currency]}`;
}

/** Коротка сума для осей графіків: 12,5 тис., 3 млн. */
export function formatCompact(value: Numeric): string {
  const number = dec(value);
  const abs = number.abs();
  if (abs.greaterThanOrEqualTo(1_000_000)) return `${formatNumber(number.div(1_000_000), { max: 1 })}${NBSP}млн`;
  if (abs.greaterThanOrEqualTo(1_000))
    return `${formatNumber(number.div(1_000), { max: abs.greaterThanOrEqualTo(10_000) ? 0 : 1 })}${NBSP}тис.`;
  return formatNumber(number, { max: 0 });
}

/** Число для поля введення: без розділення тисяч, з комою. */
export const inputNumber = (value: Numeric | null | undefined): string =>
  value === null || value === undefined || value === "" ? "" : dec(value).toFixed().replace(".", ",");

/** Закінчує речення крапкою. Скорочення одиниць («шт.», «упак.») уже мають її, і друга була б зайвою. */
export const sentence = (text: string): string => (text.endsWith(".") ? text : `${text}.`);

export const formatQuantity = (
  value: Numeric | null | undefined,
  unit?: Unit,
  options: { sign?: boolean } = {},
): string =>
  value === null || value === undefined
    ? NO_VALUE
    : `${formatNumber(value, { max: 3, sign: options.sign })}${unit ? NBSP + UNIT_INFO[unit].short : ""}`;

export const formatPercent = (
  value: Numeric | null | undefined,
  options: { sign?: boolean; max?: number } = {},
): string =>
  value === null || value === undefined
    ? NO_VALUE
    : `${formatNumber(value, { max: options.max ?? 1, sign: options.sign })}${NBSP}%`;

/** Форма слова після числа: 1 товар, 2 товари, 5 товарів. */
export function plural(count: number, [one, few, many]: readonly [string, string, string]): string {
  const n = Math.abs(count) % 100;
  const last = n % 10;
  if (n > 10 && n < 20) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

export const formatCount = (count: number, forms: readonly [string, string, string]): string =>
  `${formatNumber(count, { max: 0 })}${NBSP}${plural(count, forms)}`;

export const PRODUCTS_FORMS = ["товар", "товари", "товарів"] as const;
export const SALES_FORMS = ["чек", "чеки", "чеків"] as const;
export const VARIANTS_FORMS = ["варіант", "варіанти", "варіантів"] as const;
export const POSITIONS_FORMS = ["позиція", "позиції", "позицій"] as const;
/** Кого, що: «пораховано 1 позицію». */
export const POSITIONS_OBJECT_FORMS = ["позицію", "позиції", "позицій"] as const;
export const DAYS_FORMS = ["день", "дні", "днів"] as const;

const MONTHS = [
  "січня",
  "лютого",
  "березня",
  "квітня",
  "травня",
  "червня",
  "липня",
  "серпня",
  "вересня",
  "жовтня",
  "листопада",
  "грудня",
];
const MONTHS_SHORT = ["січ", "лют", "бер", "кві", "тра", "чер", "лип", "сер", "вер", "жов", "лис", "гру"];
const MONTH_NAMES = [
  "Січень",
  "Лютий",
  "Березень",
  "Квітень",
  "Травень",
  "Червень",
  "Липень",
  "Серпень",
  "Вересень",
  "Жовтень",
  "Листопад",
  "Грудень",
];

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** У переліку часових поясів Київ пишуть по-новому з 2022 року. Старіший телефон знає лише колишню назву. */
const FORMER_NAMES: Partial<Record<string, string>> = { "Europe/Kyiv": "Europe/Kiev" };

const clock = (timeZone: string): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timezone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    try {
      formatter = clock(timezone);
    } catch (error) {
      const former = FORMER_NAMES[timezone];
      if (!former) throw error;
      formatter = clock(former);
    }
    formatters.set(timezone, formatter);
  }
  return formatter;
}

function partsIn(timezone: string, value: string | Date): LocalParts {
  const parts: Record<string, number> = {};
  for (const { type, value: text } of formatterFor(timezone).formatToParts(new Date(value)))
    if (type !== "literal") parts[type] = Number(text);
  return parts as unknown as LocalParts;
}

const two = (value: number): string => String(value).padStart(2, "0");

/** Дата в часовому поясі організації у вигляді YYYY-MM-DD. */
export function localDate(value: string | Date, timezone: string): string {
  const { year, month, day } = partsIn(timezone, value);
  return `${year}-${two(month)}-${two(day)}`;
}

/** 5 березня 2026 або 5 березня, якщо рік поточний. Приймає і повний час, і дату без часу. */
export function formatDate(
  value: string | Date | null | undefined,
  timezone = "UTC",
  options: { year?: boolean; short?: boolean } = {},
): string {
  if (!value) return NO_VALUE;
  const plain = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00\.000Z)?$/.exec(value) : null;
  const { year, month, day } = plain
    ? { year: Number(plain[1]), month: Number(plain[2]), day: Number(plain[3]) }
    : partsIn(timezone, value);
  const name = (options.short ? MONTHS_SHORT : MONTHS)[month - 1];
  return `${day}${NBSP}${name}${options.year === false ? "" : `${NBSP}${year}`}`;
}

/** Проміжок між двома днями: «5 березня», «1–15 березня», «28 лютого – 3 березня». Рік показано, лише якщо він не поточний. */
export function formatRange(from: string, to: string, timezone: string, now: Date = new Date()): string {
  const current = localDate(now, timezone).slice(0, 4);
  const year = from.slice(0, 4) !== current || to.slice(0, 4) !== current;
  if (from === to) return formatDate(from, "UTC", { year });
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))}–${formatDate(to, "UTC", { year })}`;
  return `${formatDate(from, "UTC", { year: year && from.slice(0, 4) !== to.slice(0, 4) })}${NBSP}– ${formatDate(to, "UTC", { year })}`;
}

export function formatTime(value: string | Date, timezone: string): string {
  const { hour, minute } = partsIn(timezone, value);
  return `${two(hour)}:${two(minute)}`;
}

export const formatDateTime = (value: string | Date | null | undefined, timezone: string): string =>
  value ? `${formatDate(value, timezone)}, ${formatTime(value, timezone)}` : NO_VALUE;

/** «Сьогодні», «Вчора» або дата. Рік показано, лише якщо він не поточний. */
export function formatDay(value: string | Date, timezone: string, now: Date = new Date()): string {
  const day = localDate(value, timezone);
  const today = localDate(now, timezone);
  if (day === today) return "Сьогодні";
  const date = new Date(`${today}T12:00:00Z`);
  if (day === localDate(new Date(date.getTime() - 86_400_000), "UTC")) return "Вчора";
  return formatDate(value, timezone, { year: day.slice(0, 4) !== today.slice(0, 4) });
}

/** «Сьогодні, 14:05», «Вчора, 9:30» або звичайна дата з часом. */
export const formatRelative = (value: string | Date, timezone: string, now: Date = new Date()): string =>
  `${formatDay(value, timezone, now)}, ${formatTime(value, timezone)}`;

const BYTE_UNITS = ["Б", "КБ", "МБ", "ГБ"];

/** Розмір файла: «812 КБ», «2,4 МБ». */
export function formatBytes(size: number): string {
  const power = Math.min(Math.floor(Math.log2(Math.max(size, 1)) / 10), BYTE_UNITS.length - 1);
  const value = size / 1024 ** power;
  return `${formatNumber(value, { max: power > 1 && value < 10 ? 1 : 0 })}${NBSP}${BYTE_UNITS[power]}`;
}

export const formatMonth = (yearMonth: string): string => {
  const [year = "", month = "1"] = yearMonth.split("-");
  return `${MONTH_NAMES[Number(month) - 1]} ${year}`;
};

export const formatDayShort = (isoDay: string): string => {
  const [, month = "1", day = "1"] = isoDay.split("-");
  return `${Number(day)} ${MONTHS_SHORT[Number(month) - 1]}`;
};

const WEEKDAYS = ["Неділя", "Понеділок", "Вівторок", "Середа", "Четвер", "П'ятниця", "Субота"];

/** Підпис проміжку на осі графіка: «14:00», «5 бер», «бер 2026». */
export const bucketLabel = (bucket: string, granularity: "hour" | "day" | "month"): string => {
  if (granularity === "hour") return `${bucket.slice(11, 13)}:00`;
  if (granularity === "day") return formatDayShort(bucket);
  return `${MONTHS_SHORT[Number(bucket.slice(5, 7)) - 1]} ${bucket.slice(0, 4)}`;
};

/** Повна назва того самого проміжку: «14:00–15:00», «Вівторок, 5 березня 2026», «Березень 2026». */
export const bucketTitle = (bucket: string, granularity: "hour" | "day" | "month"): string => {
  if (granularity === "hour") return `${bucket.slice(11, 13)}:00–${two((Number(bucket.slice(11, 13)) + 1) % 24)}:00`;
  if (granularity === "month") return formatMonth(bucket);
  return `${WEEKDAYS[new Date(`${bucket}T00:00:00Z`).getUTCDay()]}, ${formatDate(bucket)}`;
};

export interface VariantAttributes {
  color?: string | null;
  size?: string | null;
  model?: string | null;
  configuration?: string | null;
}

/** «Чорний, XL». Порожній рядок для товару без варіантів. */
export const variantLabel = (variant: VariantAttributes): string =>
  [variant.color, variant.size, variant.model, variant.configuration].filter(Boolean).join(", ");
