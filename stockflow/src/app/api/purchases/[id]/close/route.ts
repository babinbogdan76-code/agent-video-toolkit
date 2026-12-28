import { apiRoute } from "@/server/api/route";
import { closePurchase } from "@/server/services/purchases";

export const POST = apiRoute(
  { permission: "purchases.manage", idempotent: true, failureTitle: "завершення закупівлі" },
  ({ ctx, params, operationKey }) => closePurchase(ctx, params.id!, operationKey),
);
