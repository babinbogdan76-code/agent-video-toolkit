import { purchaseNotesSchema, purchaseSchema } from "@/lib/schemas/purchases";
import { apiRoute } from "@/server/api/route";
import { deletePurchase, updatePurchase, updatePurchaseNotes } from "@/server/services/purchases";

export const PUT = apiRoute(
  { permission: "purchases.manage", body: purchaseSchema, failureTitle: "зміна закупівлі" },
  ({ ctx, params, body }) => updatePurchase(ctx, params.id!, body),
);
export const PATCH = apiRoute({ permission: "purchases.manage", body: purchaseNotesSchema }, ({ ctx, params, body }) =>
  updatePurchaseNotes(ctx, params.id!, body),
);
export const DELETE = apiRoute({ permission: "purchases.manage" }, ({ ctx, params }) =>
  deletePurchase(ctx, params.id!),
);
