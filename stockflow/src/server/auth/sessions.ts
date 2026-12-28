import "server-only";
import type { SessionUser } from "@/server/auth/context";
import { setActiveOrganization } from "@/server/auth/organization";
import { db } from "@/server/db/client";
import { AppError, notFound } from "@/server/errors";

/** Активні сеанси користувача. Токени не залишають сервера. */
export async function listSessions(user: Pick<SessionUser, "userId" | "sessionId">) {
  const sessions = await db().session.findMany({
    where: { userId: user.userId, expiresAt: { gt: new Date() } },
    orderBy: { updatedAt: "desc" },
    select: { id: true, ipAddress: true, userAgent: true, createdAt: true, updatedAt: true },
  });
  return sessions.map((session) => ({
    id: session.id,
    ipAddress: session.ipAddress,
    device: describeDevice(session.userAgent),
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
    current: session.id === user.sessionId,
  }));
}
export type SessionItem = Awaited<ReturnType<typeof listSessions>>[number];

export async function revokeSession(user: Pick<SessionUser, "userId">, id: string): Promise<void> {
  const { count } = await db().session.deleteMany({ where: { id, userId: user.userId } });
  if (count === 0) throw notFound("Сеанс");
}

export async function revokeOtherSessions(user: Pick<SessionUser, "userId" | "sessionId">): Promise<number> {
  return (await db().session.deleteMany({ where: { userId: user.userId, id: { not: user.sessionId } } })).count;
}

/** Організації, у яких користувач має активне членство. */
export const listOrganizations = (userId: string) =>
  db()
    .membership.findMany({
      where: { userId, status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
      select: { tenantId: true, tenant: { select: { name: true } }, role: { select: { name: true } } },
    })
    .then((rows) => rows.map((row) => ({ id: row.tenantId, name: row.tenant.name, role: row.role.name })));

export async function switchOrganization(
  user: Pick<SessionUser, "userId" | "sessionId">,
  tenantId: string,
): Promise<void> {
  const membership = await db().membership.findFirst({
    where: { userId: user.userId, tenantId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!membership) throw new AppError("FORBIDDEN", "У вас немає доступу до цієї організації.");
  await setActiveOrganization(user.sessionId, tenantId);
}

export async function updateProfileName(userId: string, name: string): Promise<void> {
  await db().user.update({ where: { id: userId }, data: { name }, select: { id: true } });
}

export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Невідомий пристрій";
  const device = /iPhone/.test(userAgent)
    ? "iPhone"
    : /iPad/.test(userAgent)
      ? "iPad"
      : /Android/.test(userAgent)
        ? "Android"
        : /Macintosh/.test(userAgent)
          ? "Mac"
          : /Windows/.test(userAgent)
            ? "Windows"
            : /Linux/.test(userAgent)
              ? "Linux"
              : "Інший пристрій";
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /OPR\//.test(userAgent)
      ? "Opera"
      : /CriOS|Chrome\//.test(userAgent)
        ? "Chrome"
        : /FxiOS|Firefox\//.test(userAgent)
          ? "Firefox"
          : /Safari\//.test(userAgent)
            ? "Safari"
            : "";
  return browser ? `${device}, ${browser}` : device;
}
