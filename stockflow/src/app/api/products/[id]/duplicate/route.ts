import { apiRoute } from "@/server/api/route";
import { duplicateProduct } from "@/server/services/products";

export const POST = apiRoute({ permission: "products.manage", idempotent: true }, ({ ctx, params, operationKey }) =>
  duplicateProduct(ctx, params.id!, operationKey),
);
