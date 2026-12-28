import { z } from "zod";
import { type Dec, type Numeric, dec } from "@/lib/decimal";
import { CURRENCIES } from "@/lib/domain/currency";
import "@/lib/schemas/locale";

/** Прибирає пробіли й апострофи між розрядами та приймає кому: саме її дає клавіатура iPhone. */
export const cleanNumber = (value: string): string => value.replace(/[\s\u00a0\u202f'’]/g, "").replace(",", ".");

/** Число, яке людина ще вводить: null, якщо поле порожнє або недописане. */
export const typedNumber = (value: string | null | undefined): Dec | null => {
  const text = cleanNumber(value ?? "");
  return /^\d+(\.\d*)?$/.test(text) ? dec(text) : null;
};

/** Не дає ввести зайві знаки після коми: копійки рахуються до сотих. */
export const limitScale = (value: string, scale = 2): string =>
  value.replace(new RegExp(`([.,]\\d{${scale}})\\d+$`), "$1");

interface DecimalOptions {
  /** Скільки знаків після коми дозволено. */
  scale: number;
  positive?: boolean;
  min?: Numeric;
  max?: Numeric;
}

const problem = (value: string, { scale, positive, min = 0, max = 999_999_999 }: DecimalOptions): string | null => {
  if (value === "") return "Заповніть поле";
  if (!/^-?\d+(\.\d*)?$/.test(value)) return "Вкажіть число, наприклад 12,5";
  const number = dec(value);
  if (positive && number.lessThanOrEqualTo(0)) return "Має бути більше за нуль";
  if (number.lessThan(dec(min)))
    return dec(min).isZero() ? "Не може бути від'ємним" : `Не менше ніж ${dec(min).toFixed()}`;
  if (number.greaterThan(dec(max))) return `Не більше ніж ${dec(max).toFixed()}`;
  if (number.decimalPlaces() > scale)
    return scale === 0 ? "Вкажіть ціле число" : `Не більше ${scale} знаків після коми`;
  return null;
};

/** Число передається рядком, щоб не втратити точність у JavaScript. */
export const decimal = (options: DecimalOptions) =>
  z
    .string({ error: "Заповніть поле" })
    .transform(cleanNumber)
    .superRefine((value, ctx) => {
      const message = problem(value, options);
      if (message) ctx.addIssue({ code: "custom", message });
    })
    .transform((value) => dec(value || 0).toFixed());

export const optionalDecimal = (options: DecimalOptions) =>
  z
    .string()
    .nullish()
    .transform((value) => cleanNumber(value ?? "") || null)
    .superRefine((value, ctx) => {
      const message = value === null ? null : problem(value, options);
      if (message) ctx.addIssue({ code: "custom", message });
    })
    .transform((value) => (value === null ? null : dec(value).toFixed()));

export const money = () => decimal({ scale: 2 });
export const positiveMoney = () => decimal({ scale: 2, positive: true });
export const quantity = () => decimal({ scale: 3, positive: true, max: 9_999_999 });
export const rate = () => decimal({ scale: 8, positive: true, max: 1_000_000 });

export const id = (message = "Оберіть значення") => z.uuid({ error: message });
export const optionalId = () =>
  z
    .union([z.uuid(), z.literal(""), z.null()])
    .optional()
    .transform((value) => value || null);

export const text = (max: number, message = "Заповніть поле") =>
  z.string({ error: message }).trim().min(1, message).max(max, `Не більше ${max} символів`);

export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Не більше ${max} символів`)
    .nullish()
    .transform((value) => value || null);

export const currency = z.enum(CURRENCIES, { error: "Оберіть валюту" });

export const isoDate = (message = "Вкажіть дату") =>
  z
    .string({ error: message })
    .regex(/^\d{4}-\d{2}-\d{2}$/, message)
    .refine((value) => {
      const date = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) && date.getUTCFullYear() >= 2000;
    }, "Такої дати не існує");

export const optionalDate = () =>
  z
    .union([isoDate(), z.literal(""), z.null()])
    .optional()
    .transform((value) => value || null);

export const email = z
  .string({ error: "Вкажіть email" })
  .trim()
  .toLowerCase()
  .min(1, "Вкажіть email")
  .pipe(z.email("Перевірте адресу пошти").max(200));

export const page = z.coerce.number().int().min(1).max(100_000).catch(1);
