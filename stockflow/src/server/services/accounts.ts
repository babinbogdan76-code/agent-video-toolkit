import "server-only";
import { APIError } from "better-auth/api";
import type { z } from "zod";
import type {
  acceptInvitationSchema,
  changePasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from "@/lib/schemas/auth";
import { type RequestInfo, forwardCookies } from "@/server/api/route";
import { recordAccountEvent } from "@/server/auth/account-events";
import { auth } from "@/server/auth/auth";
import type { SessionUser } from "@/server/auth/context";
import { acceptMembership, findInvitation, hasAccount } from "@/server/auth/invitations";
import { createOrganization, withRegistrationLock } from "@/server/auth/organization";
import { isEmailConfigured } from "@/server/env";
import { AppError, invalid } from "@/server/errors";
import { type RateLimitRule, consumeRateLimit, resetRateLimit } from "@/server/rate-limit";

/**
 * Обмеження спроб. Після восьми невдалих входів чекає лише той пристрій, з якого їх робили: інакше сторонній міг би
 * замкнути вхід самому власнику. Загальний лічильник адреси зупиняє перебір із багатьох IP.
 */
export const LIMITS = {
  loginIp: { name: "login:ip", limit: 30, windowSeconds: 15 * 60 },
  loginEmail: { name: "login:email+ip", limit: 8, windowSeconds: 15 * 60 },
  loginEmailTotal: { name: "login:email", limit: 60, windowSeconds: 60 * 60 },
  register: { name: "register:ip", limit: 10, windowSeconds: 60 * 60 },
  forgotIp: { name: "forgot:ip", limit: 10, windowSeconds: 60 * 60 },
  forgotEmail: { name: "forgot:email", limit: 3, windowSeconds: 60 * 60 },
  reset: { name: "reset:ip", limit: 15, windowSeconds: 60 * 60 },
  invitation: { name: "invite:ip", limit: 30, windowSeconds: 60 * 60 },
  password: { name: "password:user", limit: 8, windowSeconds: 15 * 60 },
} as const satisfies Record<string, RateLimitRule>;

/** Технічні заголовки для запису сеансу: з якого пристрою та адреси він створений. */
const sessionHeaders = (request: Request, info: RequestInfo): Headers => {
  const headers = new Headers({ "x-real-ip": info.ip });
  const agent = request.headers.get("user-agent");
  if (agent) headers.set("user-agent", agent.slice(0, 300));
  return headers;
};

const codeOf = (error: unknown): string | undefined =>
  error instanceof APIError ? (error.body as { code?: string } | undefined)?.code : undefined;

export async function login(
  input: z.output<typeof loginSchema>,
  request: Request,
  info: RequestInfo,
  responseHeaders: Headers,
) {
  const attempts = [
    [LIMITS.loginEmail, `${input.email} ${info.ip}`],
    [LIMITS.loginEmailTotal, input.email],
  ] as const;
  for (const [rule, subject] of attempts) await consumeRateLimit(rule, subject);
  try {
    const { headers } = await auth().api.signInEmail({
      body: { ...input, rememberMe: true },
      headers: sessionHeaders(request, info),
      returnHeaders: true,
    });
    forwardCookies(headers, responseHeaders);
  } catch (error) {
    // Та сама відповідь для невідомої адреси і неправильного пароля: сторонній не дізнається, хто тут зареєстрований.
    if (error instanceof APIError) throw invalid("Неправильна адреса пошти або пароль.");
    throw error;
  }
  for (const [rule, subject] of attempts) await resetRateLimit(rule, subject);
  return { ok: true };
}

async function signUp(
  input: { name: string; email: string; password: string },
  request: Request,
  info: RequestInfo,
  responseHeaders: Headers,
) {
  try {
    const { response, headers } = await auth().api.signUpEmail({
      body: input,
      headers: sessionHeaders(request, info),
      returnHeaders: true,
    });
    forwardCookies(headers, responseHeaders);
    return { userId: response.user.id, token: response.token };
  } catch (error) {
    if (codeOf(error)?.startsWith("USER_ALREADY_EXISTS")) {
      throw invalid("Користувач із такою адресою вже є. Увійдіть або відновіть пароль.", {
        email: "Адреса вже зареєстрована",
      });
    }
    throw error;
  }
}

/** Реєстрація власника разом з організацією. Доступна, поки це дозволяє REGISTRATION_MODE. */
export function register(
  input: z.output<typeof registerSchema>,
  request: Request,
  info: RequestInfo,
  responseHeaders: Headers,
) {
  return withRegistrationLock(async () => {
    const { userId } = await signUp(input, request, info, responseHeaders);
    await createOrganization({ name: input.organizationName, userId });
    return { ok: true };
  });
}

export async function logout(request: Request, responseHeaders: Headers) {
  const { headers } = await auth().api.signOut({ headers: request.headers, returnHeaders: true });
  forwardCookies(headers, responseHeaders);
  return { ok: true };
}

/** Відповідь однакова для наявної та невідомої адреси. */
export async function forgotPassword(email: string) {
  if (!isEmailConfigured()) {
    throw new AppError(
      "NOT_CONFIGURED",
      "Надсилання листів не налаштоване. Попросіть власника створити посилання для відновлення.",
    );
  }
  await consumeRateLimit(LIMITS.forgotEmail, email);
  await auth().api.requestPasswordReset({ body: { email } });
  return { ok: true };
}

export async function resetPassword(input: z.output<typeof resetPasswordSchema>) {
  try {
    await auth().api.resetPassword({ body: { token: input.token, newPassword: input.password } });
  } catch (error) {
    if (error instanceof APIError) throw invalid("Посилання вже використано або його термін минув. Запросіть нове.");
    throw error;
  }
  return { ok: true };
}

export async function changePassword(
  user: { userId: string },
  input: z.output<typeof changePasswordSchema>,
  request: Request,
  info: RequestInfo,
  responseHeaders: Headers,
) {
  await consumeRateLimit(LIMITS.password, user.userId);
  try {
    const { headers } = await auth().api.changePassword({
      body: { currentPassword: input.currentPassword, newPassword: input.newPassword, revokeOtherSessions: true },
      headers: request.headers,
      returnHeaders: true,
    });
    forwardCookies(headers, responseHeaders);
  } catch (error) {
    if (error instanceof APIError)
      throw invalid("Поточний пароль неправильний.", { currentPassword: "Перевірте пароль" });
    throw error;
  }
  await recordAccountEvent(user.userId, "user.password", "Змінено пароль", info);
  return { ok: true };
}

/**
 * Прийняття запрошення. Новий користувач створює пароль, наявний спершу входить у свій обліковий запис:
 * інакше той, хто перехопив посилання, отримав би доступ від чужого імені.
 */
export async function acceptInvitation(
  input: z.output<typeof acceptInvitationSchema>,
  user: SessionUser | null,
  request: Request,
  info: RequestInfo,
  responseHeaders: Headers,
) {
  const invitation = await findInvitation(input.token);
  if (user) {
    if (user.email.toLowerCase() !== invitation.email) {
      throw new AppError(
        "CONFLICT",
        `Запрошення надіслано на ${invitation.email}, а ви увійшли як ${user.email}. Вийдіть і відкрийте посилання ще раз.`,
      );
    }
    await acceptMembership(invitation, { userId: user.userId, sessionId: user.sessionId });
    return { ok: true };
  }
  if (await hasAccount(invitation.email)) {
    throw new AppError("CONFLICT", "Для цієї адреси вже є обліковий запис. Увійдіть, і запрошення відкриється знову.", {
      details: { login: true },
    });
  }
  if (!input.name || !input.password)
    throw invalid("Вкажіть ім'я та пароль.", { name: "Вкажіть ваше ім'я", password: "Створіть пароль" });
  const { userId } = await signUp(
    { name: input.name, email: invitation.email, password: input.password },
    request,
    info,
    responseHeaders,
  );
  await acceptMembership(invitation, { userId });
  return { ok: true };
}
