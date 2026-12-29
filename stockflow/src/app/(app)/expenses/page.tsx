import { HandCoins, SearchX, Tags } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader } from "@/components/layout/page";
import { type FilterField, Filters } from "@/components/list/filters";
import { Pagination } from "@/components/list/pagination";
import { SearchField } from "@/components/list/search-field";
import { Button } from "@/components/ui/button";
import type { ExpenseOptions } from "@/features/expenses/expense-dialog";
import { AddExpenseButton, ExpenseList } from "@/features/expenses/expense-list";
import { dec } from "@/lib/decimal";
import { formatCount, formatMoney, localDate } from "@/lib/format";
import { resolvePeriod } from "@/lib/period";
import { expenseListSchema } from "@/lib/schemas/finance";
import { can, requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { EXPENSES_PAGE_SIZE, listExpenseCategories, listExpenses } from "@/server/services/expenses";
import { loadRates } from "@/server/services/rates";
import { supplierOptions } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Витрати" };

const FORMS = ["витрата", "витрати", "витрат"] as const;

export default async function ExpensesPage({ searchParams }: PageProps<"/expenses">) {
  const ctx = await requirePage("finance.view");
  const query = expenseListSchema.parse(await searchParams);
  const { timezone } = ctx.settings;
  const period = query.period ? resolvePeriod(query, timezone) : null;
  const manage = can(ctx, "expenses.manage");
  const { list, categories, suppliers, rates } = await withTenant(ctx.tenantId, async (tx) => ({
    list: await listExpenses(tx, ctx, { ...query, fromDate: period?.from, toDate: period?.to }),
    categories: await listExpenseCategories(tx, query.category),
    suppliers: manage && can(ctx, "suppliers.view") ? await supplierOptions(tx) : [],
    rates: await loadRates(tx, ctx),
  }));
  const options: ExpenseOptions = {
    categories: categories.filter((category) => !category.archived),
    suppliers,
    rates,
    timezone,
    today: localDate(new Date(), timezone),
  };
  const empty = list.items.length === 0 && !query.q && !query.category && !query.paid && !period && query.page === 1;
  const unpaid = dec(list.unpaid);
  const fields: FilterField[] = [
    {
      name: "category",
      label: "Категорія",
      all: "Усі категорії",
      options: categories.map(({ id, name }) => ({ value: id, label: name })),
    },
    {
      name: "paid",
      label: "Оплата",
      all: "Оплачені й ні",
      options: [
        { value: "yes", label: "Оплачені" },
        { value: "no", label: "Не оплачені" },
      ],
    },
  ];

  return (
    <>
      <PageHeader
        title="Витрати"
        actions={
          manage && (
            <>
              <Button asChild variant="ghost" className="max-lg:size-11 max-lg:px-0">
                <Link href="/expenses/categories" aria-label="Категорії витрат">
                  <Tags /> <span className="max-lg:hidden">Категорії</span>
                </Link>
              </Button>
              {!empty && <AddExpenseButton options={options} />}
            </>
          )
        }
      >
        <div className="flex gap-2 lg:flex-wrap lg:items-center">
          <SearchField placeholder="Опис або постачальник" className="lg:max-w-md lg:min-w-72" />
          <Filters fields={fields} period={period} />
        </div>
      </PageHeader>
      {list.items.length > 0 ? (
        <>
          <p className="mb-2 px-1 text-xs text-muted-foreground tabular-nums">
            {formatCount(list.count, FORMS)} на {formatMoney(list.total)}
            {unpaid.greaterThan(0) && `, не оплачено ${formatMoney(unpaid)}`}
          </p>
          <ExpenseList items={list.items} options={options} manage={manage} />
          <Pagination
            pathname="/expenses"
            params={{
              q: query.q,
              category: query.category,
              paid: query.paid,
              period: query.period,
              from: query.from,
              to: query.to,
            }}
            page={query.page}
            pageSize={EXPENSES_PAGE_SIZE}
            total={list.count}
          />
        </>
      ) : !empty ? (
        <EmptyState
          icon={SearchX}
          title="Витрат не знайдено"
          description="Змініть період, пошук або приберіть частину фільтрів."
        >
          <Button asChild variant="secondary">
            <Link href="/expenses">Показати всі витрати</Link>
          </Button>
        </EmptyState>
      ) : (
        <EmptyState
          icon={HandCoins}
          title="Витрат ще немає"
          description={
            manage
              ? "Записуйте оренду, рекламу, доставку та інші витрати, щоб бачити чистий прибуток. Оплату товару постачальнику вносьте в самій закупівлі."
              : "Коли їх запишуть, вони з'являться тут."
          }
        >
          {manage && <AddExpenseButton options={options} wide />}
        </EmptyState>
      )}
    </>
  );
}
