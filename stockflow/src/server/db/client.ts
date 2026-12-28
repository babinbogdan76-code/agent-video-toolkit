import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { env } from "@/server/env";

/**
 * Базовий клієнт під логіном застосунку. Row Level Security на нього не діє, тому ним користуються лише
 * автентифікація, пошук членства користувача та службові перевірки. Бізнес-дані читаються через withTenant().
 */
function createClient(): PrismaClient {
  const { DATABASE_URL, DATABASE_POOL_SIZE } = env();
  const adapter = new PrismaPg({
    connectionString: DATABASE_URL,
    max: DATABASE_POOL_SIZE,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    application_name: "stockflow",
    // JIT-компіляція триває довше за самі запити: на 80 000 чеків вона додавала до них до секунди.
    options: "-c statement_timeout=30000 -c lock_timeout=8000 -c idle_in_transaction_session_timeout=60000 -c jit=off",
  });
  return new PrismaClient({ adapter, errorFormat: "minimal" });
}

const globalStore = globalThis as unknown as { stockflowPrisma?: PrismaClient };

export function db(): PrismaClient {
  // У режимі розробки модуль перезавантажується, а пул з'єднань має залишитися один.
  globalStore.stockflowPrisma ??= createClient();
  return globalStore.stockflowPrisma;
}
