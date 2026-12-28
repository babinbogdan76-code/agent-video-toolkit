import { purchaseSchema } from "@/lib/schemas/purchases";
import { apiRoute } from "@/server/api/route";
import { createPurchase } from "@/server/services/purchases";

export const POST = apiRoute(
  { permission: "purchases.manage", body: purchaseSchema, idempotent: true, failureTitle: "створення закупівлі" },
  ({ ctx, body, operationKey }) => createPurchase(ctx, body, operationKey),
);
