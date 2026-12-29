import "server-only";
import { calculateImport } from "@/lib/domain/import-calculator";
import type { CalculationInput } from "@/lib/schemas/purchases";
import { json, toJson } from "@/server/api/json";
import { type RequestContext, assertCan } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { notFound } from "@/server/errors";
import type { Prisma } from "@/generated/prisma/client";

/** Результат рахує сервер тією самою функцією, що й екран: збережений підсумок завжди відповідає введеним даним. */
async function prepare(tx: Tx, input: CalculationInput) {
  if (input.supplierId && !(await tx.supplier.findFirst({ where: { id: input.supplierId }, select: { id: true } })))
    throw notFound("Постачальника");
  return {
    title: input.title,
    supplierId: input.supplierId,
    input: input.input as Prisma.InputJsonValue,
    result: toJson(
      calculateImport({ ...input.input, rates: { UAH: 1, ...input.input.rates } }),
    ) as Prisma.InputJsonValue,
  };
}

export async function saveCalculation(ctx: RequestContext, id: string | null, input: CalculationInput) {
  assertCan(ctx, "purchases.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const data = await prepare(tx, input);
    if (id === null)
      return tx.costCalculation.create({
        data: { ...data, tenantId: ctx.tenantId, createdById: ctx.userId },
        select: { id: true },
      });
    if (!(await tx.costCalculation.findFirst({ where: { id }, select: { id: true } }))) throw notFound("Розрахунок");
    return tx.costCalculation.update({ where: { id }, data, select: { id: true } });
  });
}

export async function deleteCalculation(ctx: RequestContext, id: string) {
  assertCan(ctx, "purchases.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const { count } = await tx.costCalculation.deleteMany({ where: { id } });
    if (count === 0) throw notFound("Розрахунок");
    return { ok: true };
  });
}

export async function listCalculations(tx: Tx) {
  const rows = await tx.costCalculation.findMany({
    orderBy: { updatedAt: "desc" },
    take: 100,
    select: {
      id: true,
      title: true,
      supplierId: true,
      input: true,
      result: true,
      updatedAt: true,
      supplier: { select: { id: true, name: true } },
      createdBy: { select: { name: true } },
    },
  });
  return json(rows).map((row) => ({
    ...row,
    input: row.input as unknown as CalculationInput["input"],
    result: row.result as unknown as { unitCost: string; total: string },
  }));
}
export type CalculationItem = Awaited<ReturnType<typeof listCalculations>>[number];
