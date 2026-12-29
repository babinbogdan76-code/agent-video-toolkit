import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { emptyProduct } from "@/features/products/defaults";
import { ProductForm } from "@/features/products/product-form";
import { inputNumber } from "@/lib/format";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { orNotFound } from "@/server/page";
import { categoryOptions } from "@/server/services/categories";
import { getProduct } from "@/server/services/products";
import { loadRates } from "@/server/services/rates";
import { supplierOptions } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Редагування товару" };

export default async function EditProductPage({ params }: PageProps<"/products/[id]/edit">) {
  const ctx = await requirePage("products.manage");
  const { id } = await params;
  const { product, hasMovements, ...data } = await orNotFound(id, () =>
    withTenant(ctx.tenantId, async (tx) => {
      const found = await getProduct(tx, ctx, id);
      return {
        product: found,
        hasMovements: Boolean(
          await tx.stockMovement.findFirst({ where: { variant: { productId: id } }, select: { id: true } }),
        ),
        categories: await categoryOptions(tx, ctx),
        suppliers: can(ctx, "suppliers.view") ? await supplierOptions(tx, found.supplierId) : [],
        rates: await loadRates(tx, ctx),
      };
    }),
  );
  const values = {
    name: product.name,
    description: product.description ?? "",
    categoryId: product.categoryId ?? "",
    supplierId: product.supplierId ?? "",
    unit: product.unit,
    notes: product.notes ?? "",
    variants: product.variants
      .filter((variant) => !variant.archivedAt)
      .map((variant) => ({
        id: variant.id,
        sku: variant.sku,
        barcode: variant.barcode ?? "",
        color: variant.color ?? "",
        size: variant.size ?? "",
        model: variant.model ?? "",
        configuration: variant.configuration ?? "",
        purchasePrice: inputNumber(variant.purchasePrice),
        purchaseCurrency: variant.purchaseCurrency,
        salePrice: inputNumber(variant.salePrice),
        saleCurrency: variant.saleCurrency,
        minStock: inputNumber(variant.minStock),
        weightKg: inputNumber(variant.weightKg),
        storageLocation: variant.storageLocation ?? "",
        openingQuantity: "",
      })),
  };
  return (
    <>
      <PageHeader title={product.name} back={{ href: `/products/${id}`, label: product.name }} />
      <ProductForm {...data} product={{ id, values, hasMovements }} photosEnabled={false} initial={emptyProduct()} />
    </>
  );
}
