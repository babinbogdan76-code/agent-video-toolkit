import { isUuid } from "@/lib/id";
import { apiRoute } from "@/server/api/route";
import { notFound } from "@/server/errors";
import { cancelOperation, operationStatus } from "@/server/services/operations";

const keyOf = (params: Record<string, string>): string => {
  if (!isUuid(params.key!)) throw notFound("Операцію");
  return params.key!;
};

/** Чи завершилася операція, відповідь на яку загубилася разом із з'єднанням. */
export const GET = apiRoute({ permission: null }, ({ ctx, params }) => operationStatus(ctx, keyOf(params)));

/** Відмова від повтору: після неї операція з цим ключем уже ніколи не виконається. */
export const DELETE = apiRoute({ permission: null }, ({ ctx, params }) => cancelOperation(ctx, keyOf(params)));
