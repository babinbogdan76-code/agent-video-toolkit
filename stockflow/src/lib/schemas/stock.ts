import { z } from "zod";
import { decimal, id, optionalDecimal, optionalId, optionalText, page, quantity, text } from "@/lib/schemas/common";

const line = z.object({ variantId: id("Оберіть товар"), quantity: quantity() });
const uniqueLines = <T extends { variantId: string }>(items: T[]): boolean =>
  new Set(items.map((item) => item.variantId)).size === items.length;
const DUPLICATE = "Товар додано двічі: об'єднайте рядки";

export const stockOperationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("RECEIPT"),
    warehouseId: id("Оберіть склад"),
    reason: text(300, "Вкажіть причину"),
    items: z
      .array(line.extend({ unitCost: optionalDecimal({ scale: 4 }) }))
      .min(1, "Додайте товар")
      .max(200)
      .refine(uniqueLines, DUPLICATE),
  }),
  z.object({
    type: z.literal("WRITE_OFF"),
    warehouseId: id("Оберіть склад"),
    reason: text(300, "Вкажіть причину списання"),
    items: z.array(line).min(1, "Додайте товар").max(200).refine(uniqueLines, DUPLICATE),
  }),
  z.object({
    /** Коригування задає правильну кількість, а різницю рахує сервер. */
    type: z.literal("ADJUSTMENT"),
    warehouseId: id("Оберіть склад"),
    reason: text(300, "Вкажіть причину коригування"),
    items: z
      .array(z.object({ variantId: id("Оберіть товар"), actualQuantity: decimal({ scale: 3, max: 9_999_999 }) }))
      .min(1, "Додайте товар")
      .max(200)
      .refine(uniqueLines, DUPLICATE),
  }),
  z
    .object({
      type: z.literal("TRANSFER"),
      warehouseId: id("Оберіть склад"),
      toWarehouseId: id("Оберіть склад призначення"),
      reason: optionalText(300),
      items: z.array(line).min(1, "Додайте товар").max(200).refine(uniqueLines, DUPLICATE),
    })
    .refine((value) => value.warehouseId !== value.toWarehouseId, {
      path: ["toWarehouseId"],
      message: "Оберіть інший склад призначення",
    }),
]);
export type StockOperationInput = z.output<typeof stockOperationSchema>;

export const warehouseSchema = z.object({ name: text(80, "Вкажіть назву складу"), address: optionalText(300) });

export const movementTypes = ["RECEIPT", "SALE", "RETURN", "WRITE_OFF", "ADJUSTMENT", "TRANSFER", "INVENTORY"] as const;

export const movementListSchema = z.object({
  q: z.string().trim().max(100).catch(""),
  type: z.enum(movementTypes).optional().catch(undefined),
  warehouse: z.uuid().optional().catch(undefined),
  variant: z.uuid().optional().catch(undefined),
  product: z.uuid().optional().catch(undefined),
  /** Документ, який спричинив рух: чек разом із його поверненнями, закупівля, інвентаризація. */
  reference: z.uuid().optional().catch(undefined),
  before: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional()
    .catch(undefined),
});
export type MovementListQuery = z.output<typeof movementListSchema>;

export const stockListSchema = z.object({
  q: z.string().trim().max(100).catch(""),
  warehouse: z.uuid().optional().catch(undefined),
  category: z.uuid().optional().catch(undefined),
  stock: z.enum(["all", "in", "low", "out", "negative", "slow"]).catch("all"),
  sort: z.enum(["name", "quantity", "quantityDesc", "costDesc"]).catch("name"),
  page,
});
export type StockListQuery = z.output<typeof stockListSchema>;

export const inventoryStartSchema = z.object({
  warehouseId: id("Оберіть склад"),
  categoryId: optionalId(),
  comment: optionalText(500),
});

export const inventoryCountSchema = z.object({
  variantId: id("Оберіть товар"),
  /** null скасовує підрахунок товару. */
  quantity: optionalDecimal({ scale: 3, max: 9_999_999 }),
  /** add додає до вже порахованого: зручно під час сканування однакових товарів. */
  mode: z.enum(["set", "add"]).default("set"),
  /** Що було записано, коли людина рахувала. Число, яке тим часом записав хтось інший, сервер не затре. */
  before: optionalDecimal({ scale: 3, max: 9_999_999 }).optional(),
  /** Скільки секунд тому товар порахували, якщо тоді не було зв'язку. Довше за 30 днів сервер не пам'ятає ключів. */
  ago: z
    .number()
    .int()
    .min(0)
    .max(30 * 24 * 60 * 60)
    .default(0),
});

export const inventoryItemsSchema = z.object({
  q: z.string().trim().max(100).catch(""),
  filter: z.enum(["all", "pending", "counted", "different"]).catch("all"),
  page,
});
