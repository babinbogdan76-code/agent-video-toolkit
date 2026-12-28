import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { AddExpenseCategoryButton, ExpenseCategories } from "@/features/expenses/expense-categories";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { listExpenseCategories } from "@/server/services/expenses";

export const metadata: Metadata = { title: "Категорії витрат" };

export default async function ExpenseCategoriesPage() {
  const ctx = await requirePage("expenses.manage");
  const categories = await withTenant(ctx.tenantId, (tx) => listExpenseCategories(tx));
  return (
    <>
      <PageHeader
        title="Категорії витрат"
        back={{ href: "/expenses", label: "Витрати" }}
        actions={<AddExpenseCategoryButton />}
      />
      <ExpenseCategories categories={categories} />
    </>
  );
}
