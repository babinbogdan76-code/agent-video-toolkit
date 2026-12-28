import { stockOperationSchema } from "@/lib/schemas/stock";
import { apiRoute } from "@/server/api/route";
import { stockOperation } from "@/server/services/stock";

/** Дозвіл залежить від виду операції, тому його перевіряє сервіс: переміщення має окремий. */
export const POST = apiRoute(
  { permission: "stock.view", body: stockOperationSchema, idempotent: true, failureTitle: "складська операція" },
  ({ ctx, body, operationKey }) => stockOperation(ctx, body, operationKey),
);
