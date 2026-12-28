import { apiRoute, isUuid } from "@/server/api/route";
import { notFound } from "@/server/errors";
import { operationStatus } from "@/server/services/operations";

/** Чи завершилася операція, відповідь на яку загубилася разом із з'єднанням. */
export const GET = apiRoute({ permission: null }, async ({ ctx, params }) => {
  if (!isUuid(params.key!)) throw notFound("Операцію");
  return operationStatus(ctx, params.key!);
});
