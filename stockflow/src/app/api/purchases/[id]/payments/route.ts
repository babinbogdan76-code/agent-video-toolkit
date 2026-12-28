import { purchasePaymentSchema } from "@/lib/schemas/purchases";
import { apiRoute } from "@/server/api/route";
import { addPurchasePayment } from "@/server/services/purchases";

export const POST = apiRoute(
  { permission: "purchases.pay", body: purchasePaymentSchema, idempotent: true, failureTitle: "оплата закупівлі" },
  ({ ctx, params, body, operationKey }) => addPurchasePayment(ctx, params.id!, body, operationKey),
);
