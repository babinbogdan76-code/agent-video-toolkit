import { z } from "zod";
import { normalizeBarcode } from "@/lib/barcode";
import {
  currency,
  decimal,
  id,
  money,
  optionalDecimal,
  optionalId,
  optionalText,
  page,
  text,
} from "@/lib/schemas/common";
import { UNITS } from "@/lib/units";

export const barcodeField = () => optionalText(64).transform((value) => (value ? normalizeBarcode(value) : null));

export const variantSchema = z.object({
  id: z.uuid().optional(),
  sku: optionalText(64),
  barcode: barcodeField(),
  color: optionalText(60),
  size: optionalText(60),
  model: optionalText(60),
  configuration: optionalText(120),
  purchasePrice: optionalDecimal({ scale: 4 }),
  purchaseCurrency: currency.default("UAH"),
  salePrice: money(),
  saleCurrency: currency.default("UAH"),
  minStock: decimal({ scale: 3, max: 9_999_999 }).default("0"),
  weightKg: optionalDecimal({ scale: 4, positive: true, max: 100_000 }),
  storageLocation: optionalText(80),
  /** Початковий залишок. Враховується лише під час створення варіанта і потрапляє в журнал як надходження. */
  openingQuantity: optionalDecimal({ scale: 3, max: 9_999_999 }),
});

export const productSchema = z
  .object({
    name: text(200, "Вкажіть назву товару"),
    description: optionalText(4000),
    categoryId: optionalId(),
    supplierId: optionalId(),
    unit: z.enum(UNITS, { error: "Оберіть одиницю" }).default("PCS"),
    notes: optionalText(2000),
    variants: z.array(variantSchema).min(1, "Додайте хоча б один варіант").max(200, "Не більше 200 варіантів"),
  })
  .superRefine((product, ctx) => {
    if (product.variants.length < 2) return;
    const seen = new Map<string, number>();
    product.variants.forEach((variant, index) => {
      const signature = [variant.color, variant.size, variant.model, variant.configuration]
        .map((v) => v?.toLowerCase() ?? "")
        .join("|");
      if (signature === "|||") {
        ctx.addIssue({
          code: "custom",
          path: ["variants", index, "color"],
          message: "Вкажіть, чим відрізняється цей варіант",
        });
      } else if (seen.has(signature)) {
        ctx.addIssue({
          code: "custom",
          path: ["variants", index, "color"],
          message: `Такий самий варіант уже є (№${seen.get(signature)! + 1})`,
        });
      }
      seen.set(signature, index);
    });
  });

export type ProductInput = z.output<typeof productSchema>;
export type ProductFormValues = z.input<typeof productSchema>;
export type VariantInput = z.output<typeof variantSchema>;

export const productSorts = ["name", "newest", "updated", "price", "priceDesc", "quantity", "quantityDesc"] as const;
export const stockFilters = ["all", "in", "low", "out"] as const;

export const productListSchema = z.object({
  q: z.string().trim().max(100).catch(""),
  category: z.uuid().optional().catch(undefined),
  supplier: z.uuid().optional().catch(undefined),
  stock: z.enum(stockFilters).catch("all"),
  archived: z.enum(["1"]).optional().catch(undefined),
  sort: z.enum(productSorts).catch("name"),
  page,
});
export type ProductListQuery = z.output<typeof productListSchema>;

const ids = z.array(z.uuid()).min(1, "Оберіть товари").max(500, "За один раз можна обрати до 500 товарів");
export const bulkSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("archive"), ids }),
  z.object({ action: z.literal("restore"), ids }),
  z.object({ action: z.literal("delete"), ids }),
  z.object({ action: z.literal("category"), ids, categoryId: optionalId() }),
  z.object({ action: z.literal("supplier"), ids, supplierId: optionalId() }),
  z.object({ action: z.literal("price"), ids, percent: decimal({ scale: 2, min: -90, max: 1000 }) }),
  z.object({ action: z.literal("minStock"), ids, minStock: decimal({ scale: 3, max: 9_999_999 }) }),
]);
export type BulkInput = z.output<typeof bulkSchema>;

export const categorySchema = z.object({
  name: text(80, "Вкажіть назву категорії"),
  parentId: optionalId(),
});

export const supplierSchema = z.object({
  name: text(160, "Вкажіть назву постачальника"),
  contactName: optionalText(120),
  phone: optionalText(40),
  email: z
    .union([z.literal(""), z.null(), z.string().trim().toLowerCase().pipe(z.email("Перевірте адресу пошти"))])
    .optional()
    .transform((value) => value || null),
  address: optionalText(300),
  currency: currency.default("UAH"),
  notes: optionalText(2000),
});
export type SupplierInput = z.output<typeof supplierSchema>;

export const catalogSearchSchema = z.object({
  q: z.string().trim().max(100).default(""),
  warehouse: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const attachmentOrderSchema = z.object({ ids: z.array(id()).min(1).max(12) });
