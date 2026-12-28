import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/server/db/client";
import { AppError } from "@/server/errors";

export interface RateLimitRule {
  /** Назва дії, наприклад "login:ip". */
  name: string;
  limit: number;
  windowSeconds: number;
}

/** Ключ містить лише хеш: адреси пошти та IP у таблиці не зберігаються. */
const keyFor = (rule: RateLimitRule, subject: string): string =>
  `${rule.name}:${createHash("sha256").update(subject).digest("base64url").slice(0, 32)}`;

/**
 * Лічильник у PostgreSQL: спільний для всіх копій застосунку і не обнуляється після перезапуску.
 * Один атомарний запит, тому паралельні спроби не проскочать повз обмеження.
 */
export async function consumeRateLimit(rule: RateLimitRule, subject: string): Promise<void> {
  const key = keyFor(rule, subject);
  const rows = await db().$queryRaw<{ count: number; retry_after: number }[]>`
    INSERT INTO rate_limits AS r (key, count, window_start, expires_at)
    VALUES (${key}, 1, now(), now() + make_interval(secs => ${rule.windowSeconds}::int))
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN r.expires_at <= now() THEN 1 ELSE r.count + 1 END,
      window_start = CASE WHEN r.expires_at <= now() THEN now() ELSE r.window_start END,
      expires_at = CASE WHEN r.expires_at <= now() THEN now() + make_interval(secs => ${rule.windowSeconds}::int) ELSE r.expires_at END
    RETURNING count, GREATEST(1, CEIL(EXTRACT(EPOCH FROM expires_at - now())))::int AS retry_after`;
  const row = rows[0];
  if (row && row.count > rule.limit) {
    throw new AppError("RATE_LIMITED", `Забагато спроб. Спробуйте ще раз через ${humanWait(row.retry_after)}.`, {
      retryAfter: row.retry_after,
    });
  }
}

/** Після успішного входу лічильник невдалих спроб для цієї адреси скидається. */
export async function resetRateLimit(rule: RateLimitRule, subject: string): Promise<void> {
  await db().rateLimit.deleteMany({ where: { key: keyFor(rule, subject) } });
}

/** Прострочені лічильники видаляє щоденне обслуговування. */
export async function purgeRateLimits(): Promise<void> {
  await db().rateLimit.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}

function humanWait(seconds: number): string {
  if (seconds < 60) return `${seconds} с`;
  return `${Math.ceil(seconds / 60)} хв`;
}
