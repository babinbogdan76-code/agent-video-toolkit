import { productSchema } from "@/lib/schemas/catalog";
import { apiRoute } from "@/server/api/route";
import { createProduct } from "@/server/services/products";

export const POST = apiRoute(
  { permission: "products.manage", body: productSchema, idempotent: true, failureTitle: "додавання товару" },
  ({ ctx, body, operationKey }) => createProduct(ctx, body, operationKey),
);
