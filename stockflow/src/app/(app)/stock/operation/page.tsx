import type { Metadata } from "next";
import { z } from "zod";
import { PageHeader } from "@/components/layout/page";
import { OperationForm, type OperationType } from "@/features/stock/operation-form";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { catalogByIds } from "@/server/repositories/catalog";
import { listWarehouses } from "@/server/repositories/stock";

const querySchema = z.object({
  type: z.enum(["RECEIPT", "WRITE_OFF", "ADJUSTMENT", "TRANSFER"]).catch("RECEIPT"),
  variant: z.uuid().optional().catch(undefined),
  product: z.uuid().optional().catch(undefined),
});

export const metadata: Metadata = { title: "Складська операція" };

export default async function OperationPage({ searchParams }: PageProps<"/stock/operation">) {
  const ctx = await requirePage("stock.view");
  const query = querySchema.parse(await searchParams);
  if (!can(ctx, "stock.adjust")) await requirePage("stock.transfer");
  const type: OperationType = can(ctx, "stock.adjust")
    ? query.type === "TRANSFER" && !can(ctx, "stock.transfer")
      ? "RECEIPT"
      : query.type
    : "TRANSFER";

  const { warehouses, items } = await withTenant(ctx.tenantId, async (tx) => {
    const ids = query.variant
      ? [query.variant]
      : query.product
        ? (
            await tx.productVariant.findMany({
              where: { productId: query.product, archivedAt: null },
              orderBy: { sortOrder: "asc" },
              take: 50,
              select: { id: true },
            })
          ).map((variant) => variant.id)
        : [];
    const found = await catalogByIds(tx, ctx, ids, null);
    return {
      warehouses: await listWarehouses(tx),
      items: ids.flatMap((id) => found.find((item) => item.id === id) ?? []),
    };
  });
  const productId = items[0]?.product_id;
  const backHref = productId ? `/products/${productId}` : "/stock";

  return (
    <>
      <PageHeader title="Складська операція" back={{ href: backHref, label: productId ? "Товар" : "Склад" }} />
      <OperationForm
        initialType={type}
        source={query.variant ?? query.product}
        warehouses={warehouses}
        initialItems={items}
        backHref={backHref}
      />
    </>
  );
}
