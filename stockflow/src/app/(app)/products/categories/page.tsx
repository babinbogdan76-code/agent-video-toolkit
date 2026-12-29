import { FolderTree } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader } from "@/components/layout/page";
import { AddCategoryButton, CategoryTree } from "@/features/products/category-tree";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { categoryTree } from "@/server/services/categories";

export const metadata: Metadata = { title: "Категорії" };

export default async function CategoriesPage() {
  const ctx = await requirePage("products.manage");
  const tree = await withTenant(ctx.tenantId, (tx) => categoryTree(tx, ctx));
  const empty = tree.length === 0;
  const add = (
    <AddCategoryButton
      wide={empty}
      parents={tree.filter((node) => !node.parentId).map(({ id, name }) => ({ id, name }))}
    />
  );
  return (
    <>
      <PageHeader title="Категорії" back={{ href: "/products", label: "Товари" }} actions={!empty && add} />
      {!empty ? (
        <CategoryTree tree={tree} />
      ) : (
        <EmptyState
          icon={FolderTree}
          title="Категорій ще немає"
          description="Вони допомагають швидше знаходити товари та бачити, які групи дають прибуток."
        >
          {add}
        </EmptyState>
      )}
    </>
  );
}
