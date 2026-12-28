import "server-only";
import { randomBytes } from "node:crypto";
import { RESET_LINK_MINUTES, auth, resetPasswordUrl } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { AppError, notFound } from "@/server/errors";

/**
 * Одноразове посилання для нового пароля без пошти. Токен записується тим самим шляхом, що й під час
 * звичайного відновлення, тому діють ті самі правила: хеш у базі, одне використання, завершення сеансів.
 */
export async function createResetLink(userId: string): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  const context = await auth().$context;
  await context.internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`, value: userId, expiresAt: new Date(Date.now() + RESET_LINK_MINUTES * 60_000),
  });
  return resetPasswordUrl(token);
}

/** Для аварійного відновлення доступу власника: npm run auth:reset-link -- адреса */
export async function createResetLinkByEmail(email: string): Promise<string> {
  const user = await db().user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true } });
  if (!user) throw notFound("Користувача");
  return createResetLink(user.id);
}

/**
 * Посилання для учасника може створити керівник організації, але лише якщо цей учасник не входить до інших
 * організацій: інакше через спільний обліковий запис він отримав би доступ до чужих даних.
 */
export async function assertSoleTenantMember(userId: string, tenantId: string): Promise<void> {
  const foreign = await db().membership.findFirst({ where: { userId, tenantId: { not: tenantId } }, select: { id: true } });
  if (foreign) throw new AppError("CONFLICT", "Користувач працює і в іншій організації, тому пароль може відновити лише сам через пошту.");
}
