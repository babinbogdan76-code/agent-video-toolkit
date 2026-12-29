import "server-only";
import type { z } from "zod";
import {
  type PermissionKey,
  ROLE_DESCRIPTIONS,
  ROLE_KEYS,
  type RoleKey,
  withRequiredPermissions,
} from "@/lib/permissions";
import type { invitationSchema, memberSchema, rolePermissionsSchema } from "@/lib/schemas/settings";
import { json } from "@/server/api/json";
import { audit, diffFields } from "@/server/audit";
import { type RequestContext, assertCan } from "@/server/auth/context";
import { INVITATION_DAYS, invitationUrl, newInvitationToken } from "@/server/auth/invitations";
import { assertSoleTenantMember, createResetLink } from "@/server/auth/reset-links";
import { type Tx, withTenant } from "@/server/db/tenant";
import { sendEmail } from "@/server/email";
import { isEmailConfigured } from "@/server/env";
import { AppError, conflict, notFound } from "@/server/errors";
import { logger } from "@/server/logger";
import { assertOwner } from "@/server/services/settings";

export async function listRoles(tx: Tx) {
  const roles = await tx.role.findMany({
    include: { permissions: { select: { permissionKey: true } }, _count: { select: { memberships: true } } },
  });
  return roles
    .map((role) => ({
      id: role.id,
      key: role.key as RoleKey,
      name: role.name,
      description: ROLE_DESCRIPTIONS[role.key as RoleKey] ?? "",
      members: role._count.memberships,
      permissions: role.permissions.map((p) => p.permissionKey as PermissionKey),
    }))
    .sort((a, b) => ROLE_KEYS.indexOf(a.key) - ROLE_KEYS.indexOf(b.key));
}
export type RoleItem = Awaited<ReturnType<typeof listRoles>>[number];

export async function listMembers(tx: Tx) {
  const members = await tx.membership.findMany({
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      status: true,
      categoryScope: true,
      createdAt: true,
      role: { select: { id: true, key: true, name: true } },
      user: { select: { id: true, name: true, email: true } },
    },
  });
  const invitations = await tx.invitation.findMany({
    where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, email: true, expiresAt: true, createdAt: true, role: { select: { name: true } } },
  });
  return json({ members, invitations });
}
export type MemberItem = Awaited<ReturnType<typeof listMembers>>["members"][number];
export type InvitationItem = Awaited<ReturnType<typeof listMembers>>["invitations"][number];

/**
 * Керівник, який не є власником, не може роздати більше прав, ніж має сам: ні через роль нового учасника,
 * ні через зміну наявного. Роль власника не видає ніхто.
 */
async function assertGrantable(tx: Tx, ctx: RequestContext, roleId: string): Promise<{ key: RoleKey; name: string }> {
  const role = await tx.role.findFirst({
    where: { id: roleId },
    include: { permissions: { select: { permissionKey: true } } },
  });
  if (!role) throw notFound("Роль");
  if (role.key === "OWNER")
    throw conflict("Власник в організації один. Оберіть іншу роль.", { roleId: "Оберіть іншу роль" });
  if (
    ctx.roleKey !== "OWNER" &&
    !role.permissions.every((p) => ctx.permissions.has(p.permissionKey as PermissionKey))
  ) {
    throw new AppError("FORBIDDEN", "Ця роль має більше прав, ніж ваша. Її може призначити лише власник.");
  }
  return { key: role.key as RoleKey, name: role.name };
}

export async function invite(ctx: RequestContext, input: z.output<typeof invitationSchema>) {
  assertCan(ctx, "users.manage");
  const { token, tokenHash, expiresAt } = newInvitationToken();
  const role = await withTenant(ctx.tenantId, async (tx) => {
    const target = await assertGrantable(tx, ctx, input.roleId);
    const existing = await tx.membership.findFirst({
      where: { user: { email: input.email } },
      select: { status: true },
    });
    if (existing) {
      throw conflict(
        existing.status === "ACTIVE"
          ? "Цей користувач уже працює у вашій організації."
          : "Цей користувач вимкнений. Увімкніть його у списку.",
        { email: "Уже є в організації" },
      );
    }
    // Нове запрошення на ту саму адресу скасовує попереднє: активним завжди є лише останнє посилання.
    await tx.invitation.updateMany({
      where: { email: input.email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const invitation = await tx.invitation.create({
      data: {
        tenantId: ctx.tenantId,
        email: input.email,
        roleId: input.roleId,
        tokenHash,
        expiresAt,
        createdById: ctx.userId,
      },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "user.invite",
      entityType: "invitation",
      entityId: invitation.id,
      summary: `Запрошено ${input.email}, роль «${target.name}»`,
    });
    return target;
  });

  const url = invitationUrl(token);
  let sent = false;
  if (isEmailConfigured()) {
    try {
      await sendEmail({
        to: input.email,
        subject: `Запрошення до «${ctx.organizationName}» у StockFlow`,
        paragraphs: [
          `${ctx.userName} запрошує вас до організації «${ctx.organizationName}». Ваша роль: ${role.name}.`,
          `Посилання діє ${INVITATION_DAYS} днів і спрацює один раз.`,
        ],
        action: { label: "Прийняти запрошення", url },
      });
      sent = true;
    } catch (error) {
      // Запрошення вже створено, тому посилання повертається для ручного надсилання.
      logger.error("Лист із запрошенням не надіслано", error);
    }
  }
  return { url, sent, expiresAt };
}

export async function revokeInvitation(ctx: RequestContext, id: string) {
  assertCan(ctx, "users.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const invitation = await tx.invitation.findFirst({
      where: { id, acceptedAt: null, revokedAt: null },
      select: { email: true },
    });
    if (!invitation) throw notFound("Запрошення");
    await tx.invitation.update({ where: { id }, data: { revokedAt: new Date() }, select: { id: true } });
    await audit(tx, ctx, {
      action: "user.invite.revoke",
      entityType: "invitation",
      entityId: id,
      summary: `Скасовано запрошення для ${invitation.email}`,
    });
    return { ok: true };
  });
}

async function manageableMember(tx: Tx, ctx: RequestContext, id: string) {
  const member = await tx.membership.findFirst({
    where: { id },
    include: { role: { select: { key: true, name: true } }, user: { select: { id: true, name: true, email: true } } },
  });
  if (!member) throw notFound("Користувача");
  if (member.role.key === "OWNER") throw conflict("Обліковий запис власника змінити тут не можна.");
  if (member.userId === ctx.userId) throw conflict("Змінити власні права не можна. Попросіть власника.");
  await assertGrantable(tx, ctx, member.roleId);
  return member;
}

/** Вимкнений учасник втрачає доступ одразу: членство перевіряється на кожному запиті. */
export async function updateMember(ctx: RequestContext, id: string, input: z.output<typeof memberSchema>) {
  assertCan(ctx, "users.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const member = await manageableMember(tx, ctx, id);
    const role = await assertGrantable(tx, ctx, input.roleId);
    // Категорія, яка вже була в обмеженні, могла зникнути. Вона нічого не відкриває, тож не заважає ані вимкнути
    // працівника, ані змінити йому роль. Додати можна лише наявні.
    const added = new Set(input.categoryScope.filter((category) => !member.categoryScope.includes(category)));
    const known = await tx.category.count({ where: { id: { in: [...added] } } });
    if (known !== added.size) throw notFound("Категорію");
    await tx.membership.update({ where: { id }, data: input, select: { id: true } });
    const changes = diffFields(
      { role: member.role.name, status: member.status, categoryScope: member.categoryScope },
      { role: role.name, status: input.status, categoryScope: input.categoryScope },
    );
    if (changes)
      await audit(tx, ctx, {
        action: "user.update",
        entityType: "user",
        entityId: member.userId,
        summary: `Змінено доступ: ${member.user.name}`,
        changes,
      });
    return { id };
  });
}

export async function createMemberResetLink(ctx: RequestContext, id: string) {
  assertCan(ctx, "users.manage");
  const member = await withTenant(ctx.tenantId, async (tx) => {
    const found = await manageableMember(tx, ctx, id);
    if (found.status !== "ACTIVE") throw conflict("Спочатку увімкніть цього користувача.");
    return found;
  });
  await assertSoleTenantMember(member.userId, ctx.tenantId);
  const url = await createResetLink(member.userId);
  await withTenant(ctx.tenantId, (tx) =>
    audit(tx, ctx, {
      action: "user.reset-link",
      entityType: "user",
      entityId: member.userId,
      summary: `Створено посилання для нового пароля: ${member.user.name}`,
    }),
  );
  return { url };
}

/** Права ролей змінює лише власник. Залежні дозволи додаються автоматично. */
export async function updateRolePermissions(
  ctx: RequestContext,
  roleId: string,
  input: z.output<typeof rolePermissionsSchema>,
) {
  assertOwner(ctx);
  return withTenant(ctx.tenantId, async (tx) => {
    const role = await tx.role.findFirst({
      where: { id: roleId },
      include: { permissions: { select: { permissionKey: true } } },
    });
    if (!role) throw notFound("Роль");
    if (role.key === "OWNER") throw conflict("Власник завжди має повний доступ.");
    const before = new Set(role.permissions.map((p) => p.permissionKey));
    const after = withRequiredPermissions(input.permissions);
    const added = after.filter((key) => !before.has(key));
    const removed = [...before].filter((key) => !after.includes(key as PermissionKey));
    if (added.length + removed.length > 0) {
      await tx.rolePermission.deleteMany({ where: { roleId, permissionKey: { in: removed } } });
      await tx.rolePermission.createMany({
        data: added.map((permissionKey) => ({ tenantId: ctx.tenantId, roleId, permissionKey })),
        skipDuplicates: true,
      });
      await audit(tx, ctx, {
        action: "role.update",
        entityType: "role",
        entityId: roleId,
        summary: `Змінено права ролі «${role.name}»`,
        changes: { added, removed },
      });
    }
    return { permissions: after };
  });
}
