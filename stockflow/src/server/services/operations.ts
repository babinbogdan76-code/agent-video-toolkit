import "server-only";
import type { RequestContext } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";

/**
 * Стан операції за її ключем. Коли зв'язок обірвався посеред запиту, застосунок спершу питає, чи операція
 * встигла завершитися, і лише потім пропонує повтор. Повтор із тим самим ключем не виконає її вдруге.
 */
export function operationStatus(ctx: RequestContext, key: string) {
  return withTenant(ctx.tenantId, async (tx) => {
    const operation = await tx.idempotencyKey.findUnique({
      where: { tenantId_key: { tenantId: ctx.tenantId, key } }, select: { userId: true, operation: true, response: true },
    });
    if (!operation || operation.userId !== ctx.userId) return { status: "unknown" as const };
    return { status: "done" as const, operation: operation.operation, response: operation.response };
  });
}
