import "server-only";
import { db } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { logger } from "@/server/logger";

/**
 * Подія облікового запису в журналі дій кожної організації, де працює користувач: зміну пароля працівника має бачити
 * власник. Пароль на цей момент уже змінено, тому збій запису не перетворюється на помилку для користувача.
 */
export async function recordAccountEvent(
  userId: string,
  action: string,
  summary: string,
  info?: { ip: string; userAgent?: string },
): Promise<void> {
  try {
    const memberships = await db().membership.findMany({ where: { userId }, select: { tenantId: true } });
    for (const { tenantId } of memberships) {
      await withTenant(tenantId, (tx) =>
        tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action,
            entityType: "user",
            entityId: userId,
            summary,
            ip: info?.ip,
            userAgent: info?.userAgent?.slice(0, 300),
          },
          select: { id: true },
        }),
      );
    }
  } catch (error) {
    logger.error("Подію облікового запису не записано в журнал дій", error, { action });
  }
}
