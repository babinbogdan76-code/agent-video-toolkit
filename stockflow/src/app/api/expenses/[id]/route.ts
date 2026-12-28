import { expenseSchema } from "@/lib/schemas/finance";
import { apiRoute } from "@/server/api/route";
import { deleteExpense, updateExpense } from "@/server/services/expenses";

export const PUT = apiRoute({ permission: "expenses.manage", body: expenseSchema }, ({ ctx, params, body }) =>
  updateExpense(ctx, params.id!, body),
);
export const DELETE = apiRoute({ permission: "expenses.manage" }, ({ ctx, params }) => deleteExpense(ctx, params.id!));
