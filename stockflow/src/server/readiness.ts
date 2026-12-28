import "server-only";
import { db } from "@/server/db/client";
import { logger } from "@/server/logger";

type CheckState = "ok" | "unavailable" | "pending";

const TIMEOUT_MS = 5_000;

/** Перевірка залежностей. Подробиці збою потрапляють лише в журнал, назовні йде тільки стан. */
export async function checkReadiness(): Promise<{ database: CheckState; migrations: CheckState }> {
  try {
    const rows = await withTimeout(
      db().$queryRaw<{ applied: number; unfinished: number }[]>`
        SELECT COUNT(*) FILTER (WHERE finished_at IS NOT NULL)::int AS applied, COUNT(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)::int AS unfinished
        FROM _prisma_migrations`,
    );
    const { applied, unfinished } = rows[0]!;
    return { database: "ok", migrations: applied > 0 && unfinished === 0 ? "ok" : "pending" };
  } catch (error) {
    if (/_prisma_migrations|42P01/.test(error instanceof Error ? `${error.message} ${JSON.stringify((error as { meta?: unknown }).meta)}` : "")) return { database: "ok", migrations: "pending" };
    logger.error("Застосунок не готовий: база даних недоступна", error);
    return { database: "unavailable", migrations: "pending" };
  }
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`База не відповіла за ${TIMEOUT_MS} мс`)), TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
