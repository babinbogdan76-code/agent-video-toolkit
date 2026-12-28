import { expenseSchema } from "@/lib/schemas/finance";
import { apiRoute } from "@/server/api/route";
import { createExpense } from "@/server/services/expenses";

export const POST = apiRoute(
  { permission: "expenses.manage", body: expenseSchema, idempotent: true, failureTitle: "додавання витрати" },
  ({ ctx, body, operationKey }) => createExpense(ctx, body, operationKey),
);
