import { calculationSchema } from "@/lib/schemas/purchases";
import { apiRoute } from "@/server/api/route";
import { saveCalculation } from "@/server/services/calculations";

export const POST = apiRoute({ permission: "purchases.manage", body: calculationSchema }, ({ ctx, body }) =>
  saveCalculation(ctx, null, body),
);
