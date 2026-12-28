import { describe, expect, it } from "vitest";
import { loginSchema, registerSchema, resetPasswordSchema, changePasswordSchema } from "@/lib/schemas/auth";
import { auth } from "@/server/auth/auth";
import { loadContext } from "@/server/auth/context";
import { listOrganizations, listSessions, revokeOtherSessions, revokeSession } from "@/server/auth/sessions";
import { createResetLink } from "@/server/auth/reset-links";
import { db } from "@/server/db/client";
import {
  acceptInvitation,
  changePassword,
  forgotPassword,
  login,
  logout,
  register,
  resetPassword,
} from "@/server/services/accounts";
import { createMemberResetLink, invite, listMembers, revokeInvitation } from "@/server/services/users";
import { createOrg, inTenant, key } from "./support/factory";

const PASSWORD = "Kava-z-molokom-27";
const info = { ip: "203.0.113.7" };
const request = (cookie?: string) =>
  new Request("http://localhost:3000/api/auth", {
    method: "POST",
    headers: {
      "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari",
      origin: "http://localhost:3000",
      ...(cookie ? { cookie } : {}),
    },
  });
const cookieOf = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
const session = async (cookie: string) => {
  const found = await auth().api.getSession({ headers: new Headers({ cookie }) });
  return (
    found && {
      sessionId: found.session.id,
      userId: found.user.id,
      name: found.user.name,
      email: found.user.email,
      activeTenantId: found.session.activeTenantId ?? null,
    }
  );
};
const tokenOf = (url: string) => new URL(url).searchParams.get("token") ?? url.split("/").pop()!;

async function owner() {
  const email = `${key()}@example.test`;
  const headers = new Headers();
  await register(
    registerSchema.parse({
      name: "Олена",
      email: email.toUpperCase(),
      password: PASSWORD,
      organizationName: "Крамниця",
    }),
    request(),
    info,
    headers,
  );
  const user = (await session(cookieOf(headers)))!;
  return { email, headers, cookie: cookieOf(headers), user, ctx: (await loadContext(user))! };
}

const signIn = async (email: string, password: string, from = info) => {
  const headers = new Headers();
  await login(loginSchema.parse({ email, password }), request(), from, headers);
  return cookieOf(headers);
};

describe("облікові записи", () => {
  it("реєстрація створює власника з готовою організацією та захищений сеанс", async () => {
    const { email, headers, ctx } = await owner();
    expect(ctx).toMatchObject({ roleKey: "OWNER", organizationName: "Крамниця", userEmail: email });
    const cookie = headers.getSetCookie()[0]!;
    expect(cookie).toMatch(/^stockflow\.session_token=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(await db().warehouse.count({ where: { tenantId: ctx.tenantId, isDefault: true } })).toBe(1);
    const account = await db().account.findFirstOrThrow({ where: { userId: ctx.userId } });
    expect(account.password).not.toContain(PASSWORD);
    expect(account.password!.length).toBeGreaterThan(60);
    await expect(
      register(
        registerSchema.parse({ name: "Інший", email, password: PASSWORD, organizationName: "Друга" }),
        request(),
        info,
        new Headers(),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await db().membership.count({ where: { userId: ctx.userId } })).toBe(1);
    expect(registerSchema.safeParse({ name: "А", email, password: "12345678", organizationName: "Б" }).success).toBe(
      false,
    );
  });

  it("вхід: однакова відповідь на неправильний пароль і невідому адресу, блокування перебору", async () => {
    const { email } = await owner();
    const wrong = await signIn(email, "неправильний-пароль").catch((error: Error) => error);
    const unknown = await signIn(`${key()}@example.test`, "неправильний-пароль").catch((error: Error) => error);
    expect(wrong).toMatchObject({ code: "VALIDATION" });
    expect((unknown as Error).message).toBe((wrong as Error).message);
    expect(await session(await signIn(email, PASSWORD))).toMatchObject({ email });
    for (let i = 0; i < 8; i++) await signIn(email, "неправильний-пароль").catch(() => undefined);
    await expect(signIn(email, PASSWORD)).rejects.toMatchObject({ code: "RATE_LIMITED" });
    // Чужі спроби не замикають вхід власнику, який входить зі свого пристрою.
    expect(await session(await signIn(email, PASSWORD, { ip: "198.51.100.4" }))).toMatchObject({ email });
    // Перебір із багатьох адрес зупиняє загальний лічильник.
    await Promise.allSettled(
      Array.from({ length: 60 }, (_, i) => signIn(email, "неправильний-пароль", { ip: `192.0.2.${i}` })),
    );
    await expect(signIn(email, PASSWORD, { ip: "198.51.100.4" })).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("вихід завершує сеанс на сервері, а не лише стирає cookie", async () => {
    const { cookie } = await owner();
    const headers = new Headers();
    await logout(request(cookie), headers);
    expect(await session(cookie)).toBeNull();
  });

  it("посилання для відновлення: хеш у базі, одне використання, усі сеанси завершено", async () => {
    const { email, cookie, user } = await owner();
    const token = tokenOf(await createResetLink(user.userId));
    const stored = await db().verification.findMany();
    expect(JSON.stringify(stored)).not.toContain(token);
    await expect(
      resetPassword(resetPasswordSchema.parse({ token: `${token}x`, password: "Novyi-parol-2027" })),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await resetPassword(resetPasswordSchema.parse({ token, password: "Novyi-parol-2027" }));
    expect(await session(cookie)).toBeNull();
    await expect(signIn(email, PASSWORD)).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await session(await signIn(email, "Novyi-parol-2027"))).toMatchObject({ email });
    await expect(
      resetPassword(resetPasswordSchema.parse({ token, password: "Inshyi-parol-2028" })),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    // Пошту не налаштовано: система чесно повідомляє про це, а не вдає, що лист надіслано.
    await expect(forgotPassword(email)).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
  });

  it("зміна пароля вимагає поточний і завершує інші сеанси", async () => {
    const { email, cookie, user } = await owner();
    const other = await signIn(email, PASSWORD);
    const change = (currentPassword: string, headers = new Headers()) =>
      changePassword(
        user,
        changePasswordSchema.parse({ currentPassword, newPassword: "Zminenyi-parol-1" }),
        request(cookie),
        info,
        headers,
      );
    await expect(change("не той пароль")).rejects.toMatchObject({ code: "VALIDATION" });
    const headers = new Headers();
    await change(PASSWORD, headers);
    expect(await session(other)).toBeNull();
    expect(await session(cookieOf(headers))).toMatchObject({ email });
    const { tenantId } = (await loadContext(user))!;
    const [entry] = await db().auditLog.findMany({ where: { tenantId, action: "user.password" } });
    expect(entry).toMatchObject({ userId: user.userId, summary: "Змінено пароль", ip: info.ip });
    expect(
      JSON.stringify(entry, (_, value: unknown) => (typeof value === "bigint" ? String(value) : value)),
    ).not.toContain("Zminenyi-parol-1");
  });

  it("сеанси: перелік пристроїв і завершення лише власних", async () => {
    const { email, user } = await owner();
    const second = (await session(await signIn(email, PASSWORD)))!;
    await signIn(email, PASSWORD);
    const sessions = await listSessions(user);
    expect(sessions).toHaveLength(3);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    const stranger = await owner();
    await expect(revokeSession(stranger.user, second.sessionId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await revokeSession(user, second.sessionId);
    expect(await revokeOtherSessions(user)).toBe(1);
    expect(await listSessions(user)).toHaveLength(1);
  });

  it("запрошення: новий користувач створює пароль, посилання діє один раз", async () => {
    const { ctx } = await owner();
    const employee = await db().role.findFirstOrThrow({ where: { tenantId: ctx.tenantId, key: "EMPLOYEE" } });
    const email = `${key()}@example.test`;
    const stale = await invite(ctx, { email, roleId: employee.id });
    const { url, sent } = await invite(ctx, { email, roleId: employee.id });
    expect(sent).toBe(false);
    expect(JSON.stringify(await db().invitation.findMany({ where: { tenantId: ctx.tenantId } }))).not.toContain(
      tokenOf(url),
    );
    const accept = (token: string, headers = new Headers()) =>
      acceptInvitation({ token, name: "Тарас", password: PASSWORD }, null, request(), info, headers);
    await expect(accept(tokenOf(stale.url))).rejects.toMatchObject({ code: "NOT_FOUND" });
    const headers = new Headers();
    await accept(tokenOf(url), headers);
    const member = (await loadContext((await session(cookieOf(headers)))!))!;
    expect(member).toMatchObject({ tenantId: ctx.tenantId, roleKey: "EMPLOYEE", userEmail: email });
    await expect(accept(tokenOf(url))).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Власник може створити працівникові посилання для нового пароля без пошти.
    const reset = await createMemberResetLink(ctx, member.membershipId);
    await resetPassword({ token: tokenOf(reset.url), password: "Parol-pratsivnyka-1" });
    expect(await session(await signIn(email, "Parol-pratsivnyka-1"))).toMatchObject({ email });
    // Власник бачить у журналі і посилання, яке створив, і те, що ним скористалися.
    const actions = await db().auditLog.findMany({
      where: { tenantId: ctx.tenantId, entityId: member.userId },
      orderBy: { seq: "asc" },
      select: { action: true },
    });
    expect(actions.map((entry) => entry.action)).toEqual(["user.join", "user.reset-link", "user.password.reset"]);
  });

  it("наявний користувач приймає запрошення лише після входу у власний запис", async () => {
    const inviter = await owner();
    const guest = await owner();
    const admin = await db().role.findFirstOrThrow({ where: { tenantId: inviter.ctx.tenantId, key: "ADMIN" } });
    const { url } = await invite(inviter.ctx, { email: guest.email, roleId: admin.id });
    const token = tokenOf(url);
    await expect(
      acceptInvitation({ token, name: "Х", password: PASSWORD }, null, request(), info, new Headers()),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(acceptInvitation({ token }, inviter.user, request(), info, new Headers())).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await acceptInvitation({ token }, guest.user, request(), info, new Headers());
    expect(await listOrganizations(guest.user.userId)).toHaveLength(2);
    expect((await loadContext((await session(guest.cookie))!))?.tenantId).toBe(inviter.ctx.tenantId);

    const another = await invite(inviter.ctx, { email: `${key()}@example.test`, roleId: admin.id });
    const open = (await inTenant(inviter.ctx, listMembers)).invitations;
    await revokeInvitation(inviter.ctx, open[0]!.id);
    await expect(
      acceptInvitation(
        { token: tokenOf(another.url), name: "Х", password: PASSWORD },
        null,
        request(),
        info,
        new Headers(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(invite(await createOrg(), { email: "a@example.test", roleId: admin.id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
