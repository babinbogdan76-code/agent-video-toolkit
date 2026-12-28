import { productSchema } from "@/lib/schemas/catalog";
import { apiRoute } from "@/server/api/route";
import { updateProduct } from "@/server/services/products";

export const PUT = apiRoute(
  { permission: "products.manage", body: productSchema, failureTitle: "зміна товару" },
  ({ ctx, params, body }) => updateProduct(ctx, params.id!, body),
);
