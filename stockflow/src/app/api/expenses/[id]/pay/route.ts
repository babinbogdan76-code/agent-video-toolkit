import { expensePaymentSchema } from "@/lib/schemas/finance";
import { apiRoute } from "@/server/api/route";
import { payExpense } from "@/server/services/expenses";

export const POST = apiRoute(
  { permission: "expenses.manage", body: expensePaymentSchema, idempotent: true },
  ({ ctx, params, body, operationKey }) => payExpense(ctx, params.id!, body, operationKey),
);
