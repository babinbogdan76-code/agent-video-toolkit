import "server-only";
import { headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { cache } from "react";
import type { CostingMethod, CurrencyCode } from "@/generated/prisma/client";
import { PERMISSION_KEYS, type PermissionKey, type RoleKey, SCOPE_INCOMPATIBLE } from "@/lib/permissions";
import { auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { AppError } from "@/server/errors";

export interface TenantSettings {
  baseCurrency: CurrencyCode;
  timezone: string;
  costingMethod: CostingMethod;
  allowNegativeStock: boolean;
  slowMovingDays: number;
}

/** Хто, від імені якої організації та з якими правами виконує дію. Без нього жоден сервіс не працює. */
export interface RequestContext {
  userId: string;
  userName: string;
  userEmail: string;
  sessionId: string;
  tenantId: string;
  organizationName: string;
  membershipId: string;
  roleKey: RoleKey;
  roleName: string;
  permissions: ReadonlySet<PermissionKey>;
  /** Дозволені категорії разом із підкатегоріями. null означає, що обмежень немає. */
  categoryScope: readonly string[] | null;
  settings: TenantSettings;
  /** Технічні дані запиту для журналу дій. */
  request?: { ip?: string; userAgent?: string };
}

export interface SessionUser {
  sessionId: string;
  userId: string;
  name: string;
  email: string;
  activeTenantId: string | null;
}

export const can = (ctx: Pick<RequestContext, "permissions">, permission: PermissionKey): boolean =>
  ctx.permissions.has(permission);

/**
 * Чи видно людині весь склад. Інвентаризація і зведені сповіщення про залишки називають товари всіх категорій, тому
 * працівнику, якому відкрито лише окремі категорії, їх не показують.
 */
export const seesWholeStock = (ctx: Pick<RequestContext, "permissions" | "categoryScope">): boolean =>
  can(ctx, "stock.view") && ctx.categoryScope === null;

export function assertCan(ctx: Pick<RequestContext, "permissions">, ...permissions: PermissionKey[]): void {
  if (!permissions.every((permission) => ctx.permissions.has(permission))) {
    throw new AppError("FORBIDDEN", "У вас немає дозволу на цю дію. Зверніться до власника організації.");
  }
}

/** Членство, роль, дозволи та налаштування одним запитом. Перевіряється на кожному зверненні. */
export async function loadContext(user: SessionUser): Promise<RequestContext | null> {
  const memberships = await db().membership.findMany({
    where: { userId: user.userId, status: "ACTIVE" },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      tenantId: true,
      categoryScope: true,
      role: { select: { key: true, name: true, permissions: { select: { permissionKey: true } } } },
      tenant: { select: { name: true, settings: true } },
    },
  });
  const membership = memberships.find((m) => m.tenantId === user.activeTenantId) ?? memberships[0];
  if (!membership?.tenant.settings) return null;

  const { settings } = membership.tenant;
  const roleKey = membership.role.key as RoleKey;
  const granted = new Set(membership.role.permissions.map((p) => p.permissionKey));
  const categoryScope = await expandCategoryScope(
    membership.tenantId,
    roleKey === "OWNER" ? [] : membership.categoryScope,
  );
  return {
    userId: user.userId,
    userName: user.name,
    userEmail: user.email,
    sessionId: user.sessionId,
    tenantId: membership.tenantId,
    organizationName: membership.tenant.name,
    membershipId: membership.id,
    roleKey,
    roleName: membership.role.name,
    // Власник завжди має всі права, навіть якщо рядки ролі пошкоджено.
    permissions: new Set(
      PERMISSION_KEYS.filter(
        (key) => roleKey === "OWNER" || (granted.has(key) && !(categoryScope && SCOPE_INCOMPATIBLE.has(key))),
      ),
    ),
    categoryScope,
    settings: {
      baseCurrency: settings.baseCurrency,
      timezone: settings.timezone,
      costingMethod: settings.costingMethod,
      allowNegativeStock: settings.allowNegativeStock,
      slowMovingDays: settings.slowMovingDays,
    },
  };
}

async function expandCategoryScope(tenantId: string, scope: string[]): Promise<readonly string[] | null> {
  if (scope.length === 0) return null;
  const children = await db().category.findMany({ where: { tenantId, parentId: { in: scope } }, select: { id: true } });
  return [...new Set([...scope, ...children.map((c) => c.id)])];
}

/** Сеанс поточного користувача. Під час рендеру сторінки cookie не оновлюється: це робить API. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth().api.getSession({ headers: await headers(), query: { disableRefresh: true } });
  if (!session) return null;
  return {
    sessionId: session.session.id,
    userId: session.user.id,
    name: session.user.name,
    email: session.user.email,
    activeTenantId: session.session.activeTenantId ?? null,
  };
});

export const getContext = cache(async (): Promise<RequestContext | null> => {
  const user = await getSessionUser();
  return user ? loadContext(user) : null;
});

/** Для сторінок: гостя веде на вхід, користувача без організації на створення, без дозволу показує 403. */
export async function requirePage(...permissions: PermissionKey[]): Promise<RequestContext> {
  const user = await getSessionUser();
  if (!user) {
    const path = (await headers()).get("x-path");
    redirect(path && path !== "/" ? `/login?next=${encodeURIComponent(path)}` : "/login");
  }
  const ctx = await getContext();
  if (!ctx) redirect("/welcome");
  if (!permissions.every((permission) => ctx.permissions.has(permission))) forbidden();
  return ctx;
}

/** Те саме, коли сторінку відкриває будь-який із дозволів. */
export async function requireAnyPermission(...permissions: PermissionKey[]): Promise<RequestContext> {
  const ctx = await requirePage();
  if (!permissions.some((permission) => ctx.permissions.has(permission))) forbidden();
  return ctx;
}
