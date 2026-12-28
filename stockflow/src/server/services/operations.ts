import "server-only";
import type { RequestContext } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { notFound } from "@/server/errors";

const CANCELLED = "cancelled";

const findOperation = (tx: Tx, ctx: RequestContext, key: string) =>
  tx.idempotencyKey.findUnique({
    where: { tenantId_key: { tenantId: ctx.tenantId, key } },
    select: { userId: true, operation: true, response: true },
  });

/**
 * Стан операції за її ключем. Коли зв'язок обірвався посеред запиту, застосунок спершу питає, чи операція
 * встигла завершитися, і лише потім пропонує повтор. Повтор із тим самим ключем не виконає її вдруге.
 */
export function operationStatus(ctx: RequestContext, key: string) {
  return withTenant(ctx.tenantId, async (tx) => {
    const operation = await findOperation(tx, ctx, key);
    if (!operation || operation.userId !== ctx.userId || operation.operation === CANCELLED)
      return { status: "unknown" as const };
    return { status: "done" as const, operation: operation.operation, response: operation.response };
  });
}

/**
 * Відмова від непідтвердженої операції. Ключ займається назавжди: навіть якщо перший запит застряг у мережі
 * й дійде пізніше, він уже нічого не проведе. Якщо операція ще виконується, вставка чекає на її завершення.
 */
export function cancelOperation(ctx: RequestContext, key: string) {
  return withTenant(ctx.tenantId, async (tx) => {
    const reserved = await tx.$executeRaw`
      INSERT INTO idempotency_keys (tenant_id, key, operation, request_hash, user_id)
      VALUES (${ctx.tenantId}::uuid, ${key}::uuid, ${CANCELLED}, '', ${ctx.userId}::uuid)
      ON CONFLICT (tenant_id, key) DO NOTHING`;
    if (reserved === 1) return { status: "cancelled" as const };
    const operation = await findOperation(tx, ctx, key);
    if (!operation || operation.userId !== ctx.userId) throw notFound("Операцію");
    return operation.operation === CANCELLED
      ? { status: "cancelled" as const }
      : { status: "done" as const, operation: operation.operation, response: operation.response };
  });
}
