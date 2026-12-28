import { calculationSchema } from "@/lib/schemas/purchases";
import { apiRoute } from "@/server/api/route";
import { deleteCalculation, saveCalculation } from "@/server/services/calculations";

export const PUT = apiRoute({ permission: "purchases.manage", body: calculationSchema }, ({ ctx, params, body }) =>
  saveCalculation(ctx, params.id!, body),
);
export const DELETE = apiRoute({ permission: "purchases.manage" }, ({ ctx, params }) =>
  deleteCalculation(ctx, params.id!),
);
