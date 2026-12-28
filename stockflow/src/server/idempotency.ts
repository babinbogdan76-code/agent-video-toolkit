import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import type { RequestContext } from "@/server/auth/context";
import type { Tx } from "@/server/db/tenant";
import { AppError } from "@/server/errors";
import { type Json, toJson } from "@/server/api/json";

export interface OperationKey {
  key: string;
  operation: string;
  /** Тіло запиту: той самий ключ з іншим вмістом є помилкою клієнта, а не повтором. */
  request: unknown;
}

const hash = (value: unknown): string =>
  createHash("sha256")
    .update(JSON.stringify(toJson(value) ?? null))
    .digest("hex");

/**
 * Виконує операцію рівно один раз на ключ.
 *
 * Ключ вставляється першим у тій самій транзакції. Паралельний запит із тим самим ключем чекає на унікальному
 * індексі: якщо перший завершився успішно, другий отримує його відповідь, а якщо відкотився, виконує операцію сам.
 */
export async function once<T>(tx: Tx, ctx: RequestContext, op: OperationKey, work: () => Promise<T>): Promise<Json<T>> {
  const requestHash = hash(op.request);
  const inserted = await tx.$executeRaw`
    INSERT INTO idempotency_keys (tenant_id, key, operation, request_hash, user_id)
    VALUES (${ctx.tenantId}::uuid, ${op.key}::uuid, ${op.operation}, ${requestHash}, ${ctx.userId}::uuid)
    ON CONFLICT (tenant_id, key) DO NOTHING`;

  if (inserted === 0) {
    const existing = await tx.idempotencyKey.findUnique({
      where: { tenantId_key: { tenantId: ctx.tenantId, key: op.key } },
    });
    if (
      !existing ||
      existing.operation !== op.operation ||
      existing.requestHash !== requestHash ||
      existing.userId !== ctx.userId
    ) {
      throw new AppError("CONFLICT", "Цю операцію вже виконано з іншими даними. Оновіть сторінку.");
    }
    return existing.response as Json<T>;
  }

  const result = toJson(await work()) as Prisma.InputJsonValue;
  await tx.idempotencyKey.update({
    where: { tenantId_key: { tenantId: ctx.tenantId, key: op.key } },
    data: { response: result },
    select: { key: true },
  });
  return result as Json<T>;
}
