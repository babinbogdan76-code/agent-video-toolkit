import { z } from "zod";
import { currency, id, isoDate, optionalId, optionalText, page, positiveMoney, rate, text } from "@/lib/schemas/common";

export const expenseSchema = z.object({
  categoryId: id("Оберіть категорію"),
  amount: positiveMoney(),
  currency: currency.default("UAH"),
  exchangeRate: rate().default("1"),
  expenseDate: isoDate(),
  description: optionalText(500),
  supplierId: optionalId(),
  /** null означає, що витрату ще не оплачено. */
  payment: z.object({ method: z.enum(["CASH", "CASHLESS"]), paidAt: isoDate() }).nullable(),
});
export type ExpenseInput = z.output<typeof expenseSchema>;

export const expensePaymentSchema = z.object({ method: z.enum(["CASH", "CASHLESS"]), paidAt: isoDate() });

export const expenseCategorySchema = z.object({
  name: text(80, "Вкажіть назву категорії"),
  isOperating: z.boolean().default(true),
});

export const expenseListSchema = z.object({
  q: z.string().trim().max(100).catch(""),
  category: z.uuid().optional().catch(undefined),
  paid: z.enum(["yes", "no"]).optional().catch(undefined),
  period: z.string().max(20).optional().catch(undefined),
  from: z.string().max(10).optional().catch(undefined),
  to: z.string().max(10).optional().catch(undefined),
  page,
});
export type ExpenseListQuery = z.output<typeof expenseListSchema>;
