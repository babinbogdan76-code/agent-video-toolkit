import { apiRoute } from "@/server/api/route";
import { voidPurchasePayment } from "@/server/services/purchases";

/** Платіж анулюється, а не стирається: запис лишається в історії. */
export const DELETE = apiRoute({ permission: "purchases.pay" }, ({ ctx, params }) =>
  voidPurchasePayment(ctx, params.id!, params.paymentId!),
);
