import { z } from "zod";
import {
  currency,
  decimal,
  id,
  isoDate,
  optionalDate,
  optionalDecimal,
  optionalText,
  page,
  positiveMoney,
  quantity,
  rate,
} from "@/lib/schemas/common";

export const purchaseCostTypes = ["SHIPPING", "PACKAGING", "COMMISSION", "OTHER"] as const;
export const allocationMethods = ["BY_VALUE", "BY_QUANTITY", "BY_WEIGHT"] as const;
export const purchaseStatuses = ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"] as const;

export const purchaseSchema = z.object({
  supplierId: id("Оберіть постачальника"),
  warehouseId: id("Оберіть склад"),
  orderDate: isoDate(),
  expectedDate: optionalDate(),
  currency,
  exchangeRate: rate(),
  allocationMethod: z.enum(allocationMethods).default("BY_VALUE"),
  comment: optionalText(1000),
  items: z
    .array(
      z.object({
        variantId: id("Оберіть товар"),
        quantity: quantity(),
        unitPrice: decimal({ scale: 4 }),
      }),
    )
    .min(1, "Додайте хоча б один товар")
    .max(500, "Не більше 500 товарів в одній закупівлі")
    .refine(
      (items) => new Set(items.map((i) => i.variantId)).size === items.length,
      "Товар додано двічі: об'єднайте рядки",
    ),
  costs: z
    .array(
      z.object({
        type: z.enum(purchaseCostTypes),
        amount: positiveMoney(),
        currency,
        exchangeRate: rate(),
        comment: optionalText(200),
      }),
    )
    .max(30)
    .default([]),
  /** true одразу переводить чернетку в «Очікується». */
  place: z.boolean().default(false),
});
export type PurchaseInput = z.output<typeof purchaseSchema>;
export type PurchaseFormValues = z.input<typeof purchaseSchema>;

/** Після першого отримання змінювати можна лише те, що не впливає на собівартість. */
export const purchaseNotesSchema = z.object({ comment: optionalText(1000), expectedDate: optionalDate() });

export const receiveSchema = z.object({
  warehouseId: id("Оберіть склад"),
  comment: optionalText(500),
  items: z
    .array(z.object({ itemId: id(), quantity: quantity() }))
    .min(1, "Вкажіть, скільки товару отримано")
    .refine((items) => new Set(items.map((i) => i.itemId)).size === items.length, "Рядок повторюється"),
});

export const purchasePaymentSchema = z.object({
  direction: z.enum(["OUT", "IN"]).default("OUT"),
  method: z.enum(["CASH", "CASHLESS"]),
  amount: positiveMoney(),
  currency,
  exchangeRate: rate(),
  /** Скільки боргу закрито у валюті закупівлі. Порожнє значення рахує сервер за курсами. */
  settledAmount: optionalDecimal({ scale: 2, positive: true }),
  paidAt: isoDate(),
  comment: optionalText(300),
});
export type PurchasePaymentInput = z.output<typeof purchasePaymentSchema>;

export const purchaseListSchema = z.object({
  q: z.string().trim().max(100).catch(""),
  status: z
    .enum([...purchaseStatuses, "ACTIVE", "UNPAID"])
    .optional()
    .catch(undefined),
  supplier: z.uuid().optional().catch(undefined),
  page,
});
export type PurchaseListQuery = z.output<typeof purchaseListSchema>;

const calculatorNumber = () => decimal({ scale: 4 });
export const calculationSchema = z.object({
  title: z.string().trim().min(1, "Назвіть розрахунок").max(160),
  supplierId: z
    .union([z.uuid(), z.literal(""), z.null()])
    .optional()
    .transform((v) => v || null),
  input: z.object({
    unitPrice: calculatorNumber(),
    priceCurrency: currency,
    quantity: quantity(),
    unitWeight: calculatorNumber(),
    deliveryPerKg: calculatorNumber(),
    deliveryCurrency: currency,
    packagingPerUnit: calculatorNumber(),
    packagingCurrency: currency,
    commissionPercent: decimal({ scale: 2, max: 1000 }),
    commissionFixed: calculatorNumber(),
    commissionCurrency: currency,
    rates: z.object({ USD: rate(), EUR: rate().or(z.null()), CNY: rate() }),
    salePrice: optionalDecimal({ scale: 2 }),
  }),
});
export type CalculationInput = z.output<typeof calculationSchema>;
