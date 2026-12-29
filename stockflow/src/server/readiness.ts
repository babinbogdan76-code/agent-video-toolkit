import "server-only";
import { type PrismaClient } from "@/generated/prisma/client";
import { db } from "@/server/db/client";
import { logger } from "@/server/logger";

type CheckState = "ok" | "unavailable" | "pending";
export interface Readiness {
  database: CheckState;
  migrations: CheckState;
}

const TIMEOUT_MS = 5_000;

/**
 * Перевірка залежностей. Подробиці збою потрапляють лише в журнал, назовні йде тільки стан.
 *
 * Останню міграцію, потрібну цій версії, вписує збірка (next.config.ts). Тому нова версія не почне приймати
 * користувачів зі старою схемою, а попередня лишається готовою, навіть коли міграція наступної не вдалася.
 */
export async function checkReadiness(
  client: PrismaClient = db(),
  required = process.env.REQUIRED_MIGRATION,
): Promise<Readiness> {
  try {
    const rows = await withTimeout(
      client.$queryRaw<{ applied: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM _prisma_migrations WHERE migration_name = ${required ?? ""} AND finished_at IS NOT NULL AND rolled_back_at IS NULL
        ) AS applied`,
    );
    return { database: "ok", migrations: rows[0]!.applied ? "ok" : "pending" };
  } catch (error) {
    if (
      /_prisma_migrations|42P01/.test(
        error instanceof Error ? `${error.message} ${JSON.stringify((error as { meta?: unknown }).meta)}` : "",
      )
    )
      return { database: "ok", migrations: "pending" };
    logger.error("Застосунок не готовий: база даних недоступна", error);
    return { database: "unavailable", migrations: "pending" };
  }
}

export const isReady = (checks: Readiness): boolean => checks.database === "ok" && checks.migrations === "ok";

/**
 * Чи почала ця копія застосунку працювати: база й міграції перевіряються лише до першого успіху.
 *
 * Railway звертається до /api/health двічі по-різному. Під час розгортання чекає на успіх, перш ніж спрямувати сюди
 * користувачів. Далі опитує постійно і перезапускає копію, що не відповідає. Якби відповідь і тоді залежала від бази,
 * її короткий збій спричинив би марні перезапуски, а після кількох спроб сервіс лишився б зупиненим.
 */
export function startGate(check: () => Promise<Readiness>): () => Promise<boolean> {
  let started = false;
  let explained = false;
  return async () => {
    if (started) return true;
    const checks = await check();
    started = isReady(checks);
    // Railway напише лише, що версія не пройшла перевірку. Причину власник знайде в журналі розгортання.
    if (!started && !explained && checks.database === "ok") {
      explained = true;
      logger.warn(
        "Застосунок чекає на міграції бази. Їх виконує Pre-deploy Command: node migrate/scripts/migrate.ts (RAILWAY_DEPLOYMENT.md)",
      );
    }
    return started;
  };
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`База не відповіла за ${TIMEOUT_MS} мс`)), TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
