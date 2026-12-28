import { z } from "zod";
import {
  decimal,
  id,
  money,
  optionalDecimal,
  optionalId,
  optionalText,
  page,
  positiveMoney,
  quantity,
} from "@/lib/schemas/common";

export const discountSchema = z
  .object({ type: z.enum(["PERCENT", "AMOUNT"]), value: decimal({ scale: 2 }) })
  .refine((d) => d.type !== "PERCENT" || Number(d.value) <= 100, { path: ["value"], message: "Не більше 100 %" });

export const paymentMethods = ["CASH", "CASHLESS"] as const;

const payments = z
  .array(z.object({ method: z.enum(paymentMethods), amount: positiveMoney() }))
  .max(2)
  .refine((list) => new Set(list.map((p) => p.method)).size === list.length, "Спосіб оплати повторюється");

const cart = {
  items: z
    .array(z.object({ variantId: id("Оберіть товар"), quantity: quantity(), discount: discountSchema.nullish() }))
    .min(1, "Кошик порожній")
    .max(200, "Не більше 200 позицій в одному чеку")
    .refine(
      (items) => new Set(items.map((i) => i.variantId)).size === items.length,
      "Товар додано двічі: об'єднайте рядки",
    ),
  discount: discountSchema.nullish(),
};

export const saleSchema = z.object({
  warehouseId: optionalId(),
  ...cart,
  payments,
  /** Скільки готівки дав покупець. Потрібно лише для підрахунку решти. */
  cashReceived: optionalDecimal({ scale: 2 }),
  comment: optionalText(500),
  /** Сума, яку бачив касир. Якщо ціна тим часом змінилася, сервер відмовить і покаже нову. */
  expectedTotal: money(),
});
export type SaleInput = z.output<typeof saleSchema>;

export const returnReasons = ["NOT_SUITABLE", "DEFECT", "DAMAGED", "WRONG_ITEM", "CHANGED_MIND", "OTHER"] as const;
export const returnConditions = ["RESALABLE", "DAMAGED", "DEFECTIVE"] as const;

export const returnSchema = z.object({
  reason: z.enum(returnReasons, { error: "Оберіть причину" }),
  comment: optionalText(500),
  items: z
    .array(z.object({ saleItemId: id(), quantity: quantity(), condition: z.enum(returnConditions) }))
    .min(1, "Оберіть товар для повернення")
    .max(200),
  /** Повернення грошей покупцеві. За обміну лише різниця, якщо новий товар дешевший. */
  refunds: payments,
  exchange: z
    .object({
      ...cart,
      /** Доплата покупця, якщо новий товар дорожчий. */
      payments,
      expectedTotal: money(),
    })
    .nullish(),
});
export type ReturnInput = z.output<typeof returnSchema>;

export const saleListSchema = z.object({
  q: z.string().trim().max(100).catch(""),
  period: z.string().max(20).optional().catch(undefined),
  from: z.string().max(10).optional().catch(undefined),
  to: z.string().max(10).optional().catch(undefined),
  status: z.enum(["COMPLETED", "PARTIALLY_RETURNED", "RETURNED"]).optional().catch(undefined),
  method: z.enum(["CASH", "CASHLESS", "MIXED"]).optional().catch(undefined),
  user: z.uuid().optional().catch(undefined),
  page,
});
export type SaleListQuery = z.output<typeof saleListSchema>;
