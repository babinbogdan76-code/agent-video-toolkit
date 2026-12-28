import type { ProductFormValues } from "@/lib/schemas/catalog";
import type { Currency } from "@/lib/domain/currency";

export type VariantFormValues = ProductFormValues["variants"][number];

export const emptyVariant = (currency: Currency = "UAH"): VariantFormValues => ({
  sku: "",
  barcode: "",
  color: "",
  size: "",
  model: "",
  configuration: "",
  purchasePrice: "",
  purchaseCurrency: currency,
  salePrice: "",
  saleCurrency: "UAH",
  minStock: "0",
  weightKg: "",
  storageLocation: "",
  openingQuantity: "",
});

export const emptyProduct = (): ProductFormValues => ({
  name: "",
  description: "",
  categoryId: "",
  supplierId: "",
  unit: "PCS",
  notes: "",
  variants: [emptyVariant()],
});
