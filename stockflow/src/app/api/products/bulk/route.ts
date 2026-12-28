import { bulkSchema } from "@/lib/schemas/catalog";
import { apiRoute } from "@/server/api/route";
import { bulkProducts } from "@/server/services/products";

export const POST = apiRoute(
  { permission: "products.manage", body: bulkSchema, failureTitle: "масова зміна товарів" },
  ({ ctx, body }) => bulkProducts(ctx, body),
);
