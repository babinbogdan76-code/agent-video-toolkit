import "server-only";
import { DEFAULT_ROLE_PERMISSIONS, ROLE_KEYS, ROLE_NAMES } from "@/lib/permissions";
import type { Prisma } from "@/generated/prisma/client";
import { newId } from "@/lib/id";
import { db } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { env } from "@/server/env";
import { AppError } from "@/server/errors";

/** Категорії витрат зі специфікації. Закупівля не операційна: вона вже врахована у собівартості проданого. */
const EXPENSE_CATEGORIES = [
  { key: "PURCHASE", name: "Закупівля", isOperating: false },
  { key: "SHIPPING", name: "Доставка", isOperating: true },
  { key: "PACKAGING", name: "Пакування", isOperating: true },
  { key: "ADVERTISING", name: "Реклама", isOperating: true },
  { key: "COMMISSION", name: "Комісії", isOperating: true },
  { key: "RENT", name: "Оренда", isOperating: true },
  { key: "OTHER", name: "Інші витрати", isOperating: true },
];

const REGISTRATION_LOCK = 7_301_001;

/**
 * Чи можна зараз створити нову організацію без запрошення.
 * first-user: лише поки в системі немає жодної організації, тобто для майбутнього власника.
 */
export async function isRegistrationOpen(client: Prisma.TransactionClient = db()): Promise<boolean> {
  const mode = env().REGISTRATION_MODE;
  if (mode === "open") return true;
  if (mode === "closed") return false;
  return (await client.organization.findFirst({ select: { id: true } })) === null;
}

/** Не дає двом одночасним реєстраціям створити двох «перших» власників. */
export function withRegistrationLock<T>(work: () => Promise<T>): Promise<T> {
  return db().$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${REGISTRATION_LOCK}::bigint)`;
      if (!(await isRegistrationOpen(tx))) {
        throw new AppError("FORBIDDEN", "Реєстрацію закрито. Попросіть власника надіслати вам запрошення.");
      }
      return work();
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}

/** Нова організація одразу готова до роботи: ролі, налаштування, основний склад, категорії витрат, власник. */
export async function createOrganization(input: { name: string; userId: string; sessionId?: string }): Promise<string> {
  const tenantId = newId();
  await withTenant(tenantId, async (tx) => {
    await tx.organization.create({ data: { id: tenantId, name: input.name } });
    await tx.settings.create({ data: { tenantId } });
    await tx.warehouse.create({ data: { tenantId, name: "Основний склад", isDefault: true } });
    await tx.expenseCategory.createMany({ data: EXPENSE_CATEGORIES.map((c, i) => ({ ...c, tenantId, sortOrder: i })) });

    const roles = await tx.role.createManyAndReturn({
      data: ROLE_KEYS.map((key) => ({ tenantId, key, name: ROLE_NAMES[key] })),
      select: { id: true, key: true },
    });
    await tx.rolePermission.createMany({
      data: roles.flatMap((role) =>
        DEFAULT_ROLE_PERMISSIONS[role.key as keyof typeof DEFAULT_ROLE_PERMISSIONS].map((permissionKey) => ({
          tenantId,
          roleId: role.id,
          permissionKey,
        })),
      ),
    });
    const owner = roles.find((role) => role.key === "OWNER")!;
    await tx.membership.create({ data: { tenantId, userId: input.userId, roleId: owner.id } });
    await tx.auditLog.create({
      data: {
        tenantId,
        userId: input.userId,
        action: "organization.create",
        entityType: "organization",
        entityId: tenantId,
        summary: `Створено організацію «${input.name}»`,
      },
    });
  });
  if (input.sessionId) await setActiveOrganization(input.sessionId, tenantId);
  return tenantId;
}

export async function setActiveOrganization(sessionId: string, tenantId: string): Promise<void> {
  await db().session.updateMany({ where: { id: sessionId }, data: { activeTenantId: tenantId } });
}
