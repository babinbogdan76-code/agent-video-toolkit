import { saleSchema } from "@/lib/schemas/sales";
import { apiRoute } from "@/server/api/route";
import { createSale } from "@/server/services/sales";

export const POST = apiRoute(
  { permission: "sales.create", body: saleSchema, idempotent: true, failureTitle: "продаж" },
  ({ ctx, body, operationKey }) => createSale(ctx, body, operationKey),
);
