import { expenseCategorySchema } from "@/lib/schemas/finance";
import { apiRoute } from "@/server/api/route";
import { deleteExpenseCategory, saveExpenseCategory } from "@/server/services/expenses";

export const PUT = apiRoute({ permission: "expenses.manage", body: expenseCategorySchema }, ({ ctx, params, body }) =>
  saveExpenseCategory(ctx, params.id!, body),
);
export const DELETE = apiRoute({ permission: "expenses.manage" }, ({ ctx, params }) =>
  deleteExpenseCategory(ctx, params.id!),
);
