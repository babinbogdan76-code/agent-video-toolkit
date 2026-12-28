import { z } from "zod";
import { IMPORT_FIELDS, type ImportField } from "@/lib/domain/product-import";

const fieldKeys = IMPORT_FIELDS.map((field) => field.key) as [ImportField, ...ImportField[]];

export const importMappingSchema = z
  .partialRecord(z.enum(fieldKeys), z.number().int().min(0).max(100))
  .refine((mapping) => mapping.name !== undefined, "Вкажіть, у якому стовпці назва товару")
  .refine(
    (mapping) => new Set(Object.values(mapping)).size === Object.values(mapping).length,
    "Один стовпець не може відповідати двом полям",
  );

export const importRowFilters = ["all", "new", "existing", "errors"] as const;
export type ImportRowFilter = (typeof importRowFilters)[number];

export const importPreviewSchema = z.object({
  mapping: importMappingSchema,
  filter: z.enum(importRowFilters).default("all"),
  page: z.number().int().min(1).max(10_000).default(1),
});

export const importCommitSchema = z.object({
  /** Рішення щодо товарів, які вже є. Без явного вибору наявні дані не змінюються. */
  existing: z.enum(["skip", "update"]),
  /** Підсумок, який бачив користувач. Якщо дані тим часом змінилися, потрібен новий перегляд. */
  expected: z.object({
    created: z.number().int(),
    variants: z.number().int(),
    updated: z.number().int(),
    errors: z.number().int(),
  }),
});
export type ImportCommitInput = z.output<typeof importCommitSchema>;
