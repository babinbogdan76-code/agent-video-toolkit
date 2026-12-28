import { categorySchema } from "@/lib/schemas/catalog";
import { apiRoute } from "@/server/api/route";
import { deleteCategory, updateCategory } from "@/server/services/categories";

export const PUT = apiRoute({ permission: "products.manage", body: categorySchema }, ({ ctx, params, body }) =>
  updateCategory(ctx, params.id!, body),
);
export const DELETE = apiRoute({ permission: "products.manage" }, ({ ctx, params }) => deleteCategory(ctx, params.id!));
