import { categorySchema } from "@/lib/schemas/catalog";
import { apiRoute } from "@/server/api/route";
import { createCategory } from "@/server/services/categories";

export const POST = apiRoute({ permission: "products.manage", body: categorySchema }, ({ ctx, body }) =>
  createCategory(ctx, body),
);
