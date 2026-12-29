import "server-only";
import type { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { dec, roundMoney } from "@/lib/decimal";
import type { Currency } from "@/lib/domain/currency";
import { formatMoney, localDate } from "@/lib/format";
import { archivedName } from "@/lib/options";
import type {
  ExpenseInput,
  ExpenseListQuery,
  expenseCategorySchema,
  expensePaymentSchema,
} from "@/lib/schemas/finance";
import { likePattern, normalizeSearch } from "@/lib/search";
import { json } from "@/server/api/json";
import { audit, diffFields } from "@/server/audit";
import { type RequestContext, assertCan } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { conflict, invalid, notFound } from "@/server/errors";
import { once } from "@/server/idempotency";
import { paymentTime, toDate } from "@/server/services/purchases";

type ExpensePayment = z.output<typeof expensePaymentSchema>;

async function prepare(tx: Tx, ctx: RequestContext, input: ExpenseInput) {
  const category = await tx.expenseCategory.findFirst({ where: { id: input.categoryId }, select: { name: true } });
  if (!category) throw notFound("Категорію витрат");
  if (input.supplierId && !(await tx.supplier.findFirst({ where: { id: input.supplierId }, select: { id: true } })))
    throw notFound("Постачальника");
  const exchangeRate = input.currency === ctx.settings.baseCurrency ? "1" : input.exchangeRate;
  return {
    category,
    data: {
      categoryId: input.categoryId,
      amount: input.amount,
      currency: input.currency,
      exchangeRate,
      amountBase: roundMoney(dec(input.amount).times(dec(exchangeRate))).toFixed(),
      expenseDate: toDate(input.expenseDate),
      description: input.description,
      supplierId: input.supplierId,
    },
  };
}

const pay = (
  tx: Tx,
  ctx: RequestContext,
  expenseId: string,
  data: { amount: string; currency: Currency; exchangeRate: string; amountBase: string },
  payment: ExpensePayment,
) =>
  tx.payment.create({
    data: {
      tenantId: ctx.tenantId,
      direction: "OUT",
      kind: "EXPENSE",
      method: payment.method,
      amount: data.amount,
      currency: data.currency,
      exchangeRate: data.exchangeRate,
      amountBase: data.amountBase,
      expenseId,
      paidAt: paymentTime(payment.paidAt, ctx.settings.timezone),
      createdById: ctx.userId,
    },
    select: { id: true },
  });

const voidPayments = (tx: Tx, ctx: RequestContext, expenseId: string) =>
  tx.payment.updateMany({
    where: { expenseId, voidedAt: null },
    data: { voidedAt: new Date(), voidedById: ctx.userId },
  });

export async function createExpense(ctx: RequestContext, input: ExpenseInput, operationKey: string) {
  assertCan(ctx, "expenses.manage");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: "expense.create", request: input }, async () => {
      const { data, category } = await prepare(tx, ctx, input);
      const expense = await tx.expense.create({
        data: { ...data, tenantId: ctx.tenantId, createdById: ctx.userId },
        select: { id: true },
      });
      if (input.payment) await pay(tx, ctx, expense.id, data, input.payment);
      await audit(tx, ctx, {
        action: "expense.create",
        entityType: "expense",
        entityId: expense.id,
        summary: `Додано витрату «${category.name}» на ${formatMoney(input.amount, input.currency)}`,
      });
      return { id: expense.id };
    }),
  );
}

async function lockExpense(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM expenses WHERE id = ${id}::uuid FOR UPDATE`;
  const expense = await tx.expense.findFirst({
    where: { id, deletedAt: null },
    include: { category: { select: { name: true } }, payments: { where: { voidedAt: null } } },
  });
  if (!expense) throw notFound("Витрату");
  if (expense.purchaseId)
    throw conflict("Ця витрата виникла під час завершення закупівлі, тому змінити її окремо не можна.");
  return expense;
}

/** Зміна суми або оплати анулює попередній платіж і створює новий: рух грошей зберігає повну історію. */
export async function updateExpense(ctx: RequestContext, id: string, input: ExpenseInput) {
  assertCan(ctx, "expenses.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const before = await lockExpense(tx, id);
    const { data, category } = await prepare(tx, ctx, input);
    const current = before.payments[0];
    await tx.expense.update({ where: { id }, data, select: { id: true } });
    const samePayment =
      (!current && !input.payment) ||
      (current &&
        input.payment &&
        current.method === input.payment.method &&
        dec(current.amount).equals(dec(data.amount)) &&
        current.currency === data.currency &&
        dec(current.exchangeRate).equals(dec(data.exchangeRate)) &&
        localDate(current.paidAt, ctx.settings.timezone) === input.payment.paidAt);
    if (!samePayment) {
      await voidPayments(tx, ctx, id);
      if (input.payment) await pay(tx, ctx, id, data, input.payment);
    }
    const changes = diffFields(before, data);
    if (changes || !samePayment) {
      await audit(tx, ctx, {
        action: "expense.update",
        entityType: "expense",
        entityId: id,
        summary: `Змінено витрату «${category.name}»`,
        changes: changes ?? { payment: "Змінено оплату" },
      });
    }
    return { id };
  });
}

export async function payExpense(ctx: RequestContext, id: string, payment: ExpensePayment, operationKey: string) {
  assertCan(ctx, "expenses.manage");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: "expense.pay", request: { id, ...payment } }, async () => {
      const expense = await lockExpense(tx, id);
      if (expense.payments.length > 0) throw conflict("Цю витрату вже оплачено.");
      await pay(
        tx,
        ctx,
        id,
        {
          amount: dec(expense.amount).toFixed(),
          currency: expense.currency,
          exchangeRate: dec(expense.exchangeRate).toFixed(),
          amountBase: dec(expense.amountBase).toFixed(),
        },
        payment,
      );
      await audit(tx, ctx, {
        action: "expense.pay",
        entityType: "expense",
        entityId: id,
        summary: `Оплачено витрату «${expense.category.name}» на ${formatMoney(expense.amount, expense.currency)}`,
      });
      return { id };
    }),
  );
}

export async function deleteExpense(ctx: RequestContext, id: string) {
  assertCan(ctx, "expenses.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const expense = await lockExpense(tx, id);
    await voidPayments(tx, ctx, id);
    await tx.expense.update({ where: { id }, data: { deletedAt: new Date() }, select: { id: true } });
    await audit(tx, ctx, {
      action: "expense.delete",
      entityType: "expense",
      entityId: id,
      summary: `Видалено витрату «${expense.category.name}» на ${formatMoney(expense.amount, expense.currency)}`,
    });
    return { ok: true };
  });
}

export const EXPENSES_PAGE_SIZE = 30;

export async function listExpenses(
  tx: Tx,
  ctx: RequestContext,
  query: ExpenseListQuery & { fromDate?: string; toDate?: string },
  pageSize = EXPENSES_PAGE_SIZE,
) {
  const paid = Prisma.sql`EXISTS (SELECT 1 FROM payments pay WHERE pay.tenant_id = e.tenant_id AND pay.expense_id = e.id AND pay.voided_at IS NULL)`;
  const where = Prisma.sql`e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL
    AND ${query.category ? Prisma.sql`e.category_id = ${query.category}::uuid` : Prisma.sql`true`}
    AND ${query.fromDate ? Prisma.sql`e.expense_date >= ${query.fromDate}::date` : Prisma.sql`true`} AND ${query.toDate ? Prisma.sql`e.expense_date <= ${query.toDate}::date` : Prisma.sql`true`}
    AND ${query.paid === "yes" ? Prisma.sql`(${paid} OR e.purchase_id IS NOT NULL)` : query.paid === "no" ? Prisma.sql`(NOT ${paid} AND e.purchase_id IS NULL)` : Prisma.sql`true`}
    AND ${query.q ? Prisma.sql`sf_normalize(concat_ws(' ', c.name, e.description, s.name)) LIKE ${likePattern(normalizeSearch(query.q))}` : Prisma.sql`true`}`;
  const from = Prisma.sql`FROM expenses e JOIN expense_categories c ON c.id = e.category_id LEFT JOIN suppliers s ON s.id = e.supplier_id`;
  const rows = await tx.$queryRaw<
    {
      id: string;
      category_id: string;
      category_name: string;
      is_operating: boolean;
      amount: Prisma.Decimal;
      currency: Currency;
      exchange_rate: Prisma.Decimal;
      amount_base: Prisma.Decimal;
      expense_date: Date;
      description: string | null;
      supplier_id: string | null;
      supplier_name: string | null;
      purchase_id: string | null;
      user_name: string | null;
      method: "CASH" | "CASHLESS" | null;
      paid_at: Date | null;
    }[]
  >`
    SELECT e.id, e.category_id, c.name AS category_name, c.is_operating, e.amount, e.currency::text AS currency, e.exchange_rate, e.amount_base, e.expense_date, e.description,
      e.supplier_id, s.name AS supplier_name, e.purchase_id, u.name AS user_name, pay.method::text AS method, pay.paid_at
    ${from} LEFT JOIN users u ON u.id = e.created_by
    LEFT JOIN LATERAL (SELECT method, paid_at FROM payments WHERE tenant_id = e.tenant_id AND expense_id = e.id AND voided_at IS NULL LIMIT 1) pay ON true
    WHERE ${where} ORDER BY e.expense_date DESC, e.created_at DESC LIMIT ${pageSize} OFFSET ${(query.page - 1) * pageSize}`;
  const totals = await tx.$queryRaw<{ count: number; total: Prisma.Decimal; unpaid: Prisma.Decimal }[]>`
    SELECT COUNT(*)::int AS count, COALESCE(SUM(e.amount_base), 0) AS total, COALESCE(SUM(e.amount_base) FILTER (WHERE NOT ${paid} AND e.purchase_id IS NULL), 0) AS unpaid ${from} WHERE ${where}`;
  return { ...json(totals[0]!), items: json(rows) };
}
export type ExpenseListItem = Awaited<ReturnType<typeof listExpenses>>["items"][number];

/** `selected`: категорія, за якою вже відібрано список. Вона лишається у виборі навіть з архіву. */
export async function listExpenseCategories(tx: Tx, selected?: string) {
  const rows = await tx.expenseCategory.findMany({
    where: selected ? { OR: [{ archivedAt: null }, { id: selected }] } : { archivedAt: null },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, key: true, name: true, isOperating: true, archivedAt: true },
  });
  return rows.map(({ archivedAt, name, ...row }) => ({
    ...row,
    name: archivedAt ? archivedName(name) : name,
    archived: archivedAt !== null,
  }));
}

export async function saveExpenseCategory(
  ctx: RequestContext,
  id: string | null,
  input: z.output<typeof expenseCategorySchema>,
) {
  assertCan(ctx, "expenses.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    if (id) {
      const existing = await tx.expenseCategory.findFirst({ where: { id } });
      if (!existing) throw notFound("Категорію витрат");
      if (existing.key) throw conflict("Стандартну категорію змінити не можна: на неї спираються звіти.");
      await tx.expenseCategory.update({ where: { id }, data: input, select: { id: true } });
      // Від ознаки «зменшує прибуток» залежать і вже показані звіти, тому зміна має лишити слід.
      const changes = diffFields(existing, input);
      if (changes)
        await audit(tx, ctx, {
          action: "expense.category.update",
          entityType: "expense_category",
          entityId: id,
          summary: `Змінено категорію витрат «${input.name}»`,
          changes,
        });
      return { id };
    }
    const last = await tx.expenseCategory.aggregate({ _max: { sortOrder: true } });
    const created = await tx.expenseCategory.create({
      data: { ...input, tenantId: ctx.tenantId, sortOrder: (last._max.sortOrder ?? 0) + 1 },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "expense.category.create",
      entityType: "expense_category",
      entityId: created.id,
      summary: `Додано категорію витрат «${input.name}»`,
    });
    return created;
  });
}

/** Категорія з витратами архівується: старі звіти мають і далі показувати її назву. */
export async function deleteExpenseCategory(ctx: RequestContext, id: string) {
  assertCan(ctx, "expenses.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const category = await tx.expenseCategory.findFirst({
      where: { id },
      include: { _count: { select: { expenses: true } } },
    });
    if (!category) throw notFound("Категорію витрат");
    if (category.key) throw invalid("Стандартну категорію видалити не можна.");
    if (category._count.expenses > 0)
      await tx.expenseCategory.update({ where: { id }, data: { archivedAt: new Date() }, select: { id: true } });
    else await tx.expenseCategory.delete({ where: { id }, select: { id: true } });
    await audit(tx, ctx, {
      action: "expense.category.delete",
      entityType: "expense_category",
      entityId: id,
      summary: `Видалено категорію витрат «${category.name}»`,
    });
    return { ok: true };
  });
}
