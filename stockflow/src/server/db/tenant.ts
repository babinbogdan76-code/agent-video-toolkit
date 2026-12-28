import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db/client";

export type Tx = Prisma.TransactionClient;

interface TenantOptions {
  /** Скільки мілісекунд дозволено транзакції. Імпорт і масові операції потребують більше. */
  timeout?: number;
}

/**
 * Єдиний шлях до даних організації.
 *
 * Транзакція перемикається на роль stockflow_app, яка бачить лише рядки з tenant_id цієї організації
 * (Row Level Security) і не має права змінювати журнали та проведені документи. Обидва налаштування діють
 * тільки до кінця транзакції, тож з'єднання повертається в пул чистим.
 */
export function withTenant<T>(tenantId: string, work: (tx: Tx) => Promise<T>, options: TenantOptions = {}): Promise<T> {
  return db().$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('role', 'stockflow_app', true), set_config('app.tenant_id', ${tenantId}, true)`;
      return work(tx);
    },
    { maxWait: 6_000, timeout: options.timeout ?? 20_000 },
  );
}
