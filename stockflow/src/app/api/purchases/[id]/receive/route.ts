import { receiveSchema } from "@/lib/schemas/purchases";
import { apiRoute } from "@/server/api/route";
import { receivePurchase } from "@/server/services/purchases";

export const POST = apiRoute(
  { permission: "purchases.receive", body: receiveSchema, idempotent: true, failureTitle: "отримання закупівлі" },
  ({ ctx, params, body, operationKey }) => receivePurchase(ctx, params.id!, body, operationKey),
);
