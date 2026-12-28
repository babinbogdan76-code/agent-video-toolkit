import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { emptyProduct } from "@/features/products/defaults";
import { ProductForm } from "@/features/products/product-form";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { isStorageConfigured } from "@/server/env";
import { categoryOptions } from "@/server/services/categories";
import { loadRates } from "@/server/services/rates";
import { supplierOptions } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Новий товар" };

export default async function NewProductPage() {
  const ctx = await requirePage("products.manage");
  const data = await withTenant(ctx.tenantId, async (tx) => ({
    categories: await categoryOptions(tx, ctx),
    suppliers: can(ctx, "suppliers.view") ? await supplierOptions(tx) : [],
    rates: await loadRates(tx, ctx),
  }));
  return (
    <>
      <PageHeader title="Новий товар" back={{ href: "/products", label: "Товари" }} />
      <ProductForm {...data} photosEnabled={isStorageConfigured()} initial={emptyProduct()} />
    </>
  );
}
