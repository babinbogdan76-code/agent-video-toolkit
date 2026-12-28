import { returnSchema } from "@/lib/schemas/sales";
import { apiRoute } from "@/server/api/route";
import { createReturn } from "@/server/services/returns";

export const POST = apiRoute(
  { permission: "returns.create", body: returnSchema, idempotent: true, failureTitle: "повернення" },
  ({ ctx, params, body, operationKey }) => createReturn(ctx, params.id!, body, operationKey),
);
