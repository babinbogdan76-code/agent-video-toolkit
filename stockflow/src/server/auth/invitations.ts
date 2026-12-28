import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { setActiveOrganization } from "@/server/auth/organization";
import { db } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { env } from "@/server/env";
import { AppError } from "@/server/errors";

export const INVITATION_DAYS = 7;

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Токен існує лише в посиланні. У базі зберігається його хеш, тому копія бази не дає доступу. */
export function newInvitationToken(): { token: string; tokenHash: string; expiresAt: Date } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000) };
}

export const invitationUrl = (token: string): string => `${env().APP_URL}/invite/${token}`;

export interface OpenInvitation {
  id: string;
  tenantId: string;
  roleId: string;
  email: string;
  roleName: string;
  organizationName: string;
}

/** Пошук до входу в систему: організація ще невідома, тому запит іде поза withTenant і лише за хешем токена. */
export async function findInvitation(token: string): Promise<OpenInvitation> {
  const invitation = await db().invitation.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      tenantId: true,
      roleId: true,
      email: true,
      expiresAt: true,
      acceptedAt: true,
      revokedAt: true,
      role: { select: { name: true } },
      tenant: { select: { name: true } },
    },
  });
  if (!invitation || invitation.revokedAt || invitation.acceptedAt || invitation.expiresAt < new Date()) {
    throw new AppError("NOT_FOUND", "Запрошення вже використано, скасовано або його термін минув. Попросіть нове.");
  }
  return {
    id: invitation.id,
    tenantId: invitation.tenantId,
    roleId: invitation.roleId,
    email: invitation.email,
    roleName: invitation.role.name,
    organizationName: invitation.tenant.name,
  };
}

export const hasAccount = async (email: string): Promise<boolean> =>
  (await db().user.findUnique({ where: { email }, select: { id: true } })) !== null;

/** Позначка про використання і членство створюються разом: одним посиланням не скористаються двічі. */
export async function acceptMembership(
  invitation: OpenInvitation,
  user: { userId: string; sessionId?: string },
): Promise<void> {
  await withTenant(invitation.tenantId, async (tx) => {
    const { count } = await tx.invitation.updateMany({
      where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { acceptedAt: new Date(), acceptedById: user.userId },
    });
    if (count === 0) throw new AppError("NOT_FOUND", "Запрошення вже використано або скасовано.");
    await tx.membership.upsert({
      where: { tenantId_userId: { tenantId: invitation.tenantId, userId: user.userId } },
      create: { tenantId: invitation.tenantId, userId: user.userId, roleId: invitation.roleId },
      update: { roleId: invitation.roleId, status: "ACTIVE", categoryScope: [] },
    });
    await tx.auditLog.create({
      data: {
        tenantId: invitation.tenantId,
        userId: user.userId,
        action: "user.join",
        entityType: "user",
        entityId: user.userId,
        summary: `${invitation.email} приєднався до організації, роль «${invitation.roleName}»`,
      },
      select: { id: true },
    });
  });
  if (user.sessionId) await setActiveOrganization(user.sessionId, invitation.tenantId);
}
