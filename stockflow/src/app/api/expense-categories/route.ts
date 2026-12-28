import { expenseCategorySchema } from "@/lib/schemas/finance";
import { apiRoute } from "@/server/api/route";
import { saveExpenseCategory } from "@/server/services/expenses";

export const POST = apiRoute({ permission: "expenses.manage", body: expenseCategorySchema }, ({ ctx, body }) =>
  saveExpenseCategory(ctx, null, body),
);
