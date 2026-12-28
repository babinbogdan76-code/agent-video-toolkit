import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/passwords";
import { db } from "@/server/db/client";
import { sendEmail } from "@/server/email";
import { env } from "@/server/env";
import { logger } from "@/server/logger";

export const SESSION_DAYS = 30;
export const RESET_LINK_MINUTES = 60;

function createAuth() {
  const { APP_URL, BETTER_AUTH_SECRET } = env();
  return betterAuth({
    appName: "StockFlow",
    baseURL: APP_URL,
    basePath: "/api/auth",
    secret: BETTER_AUTH_SECRET,
    database: prismaAdapter(db(), { provider: "postgresql" }),
    trustedOrigins: [APP_URL],
    telemetry: { enabled: false },
    logger: { disabled: true },
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
      resetPasswordTokenExpiresIn: RESET_LINK_MINUTES * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        await sendEmail({
          to: user.email,
          subject: "Відновлення пароля StockFlow",
          paragraphs: [
            "Ми отримали запит на зміну пароля до вашого облікового запису StockFlow.",
            `Посилання діє ${RESET_LINK_MINUTES} хвилин і спрацює один раз. Якщо ви не робили цього запиту, просто не відкривайте його: пароль залишиться попереднім.`,
          ],
          action: { label: "Створити новий пароль", url: resetPasswordUrl(token) },
        });
      },
    },
    session: {
      expiresIn: SESSION_DAYS * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
      // Кеш сеансу в cookie вимкнено: вихід, блокування працівника та зміна ролі діють негайно.
      cookieCache: { enabled: false },
      additionalFields: {
        activeTenantId: { type: "string", required: false, input: false },
      },
    },
    // У базі зберігається хеш токена відновлення: витік таблиці не дає змоги змінити пароль.
    verification: { storeIdentifier: "hashed" },
    rateLimit: { enabled: false }, // власне обмеження у src/server/rate-limit.ts діє і для серверних викликів
    advanced: {
      cookiePrefix: "stockflow",
      useSecureCookies: APP_URL.startsWith("https://"),
      database: { generateId: false },
      ipAddress: { ipAddressHeaders: ["x-real-ip"] },
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", path: "/" },
    },
    onAPIError: {
      onError: (error) => logger.warn("Помилка автентифікації", { code: (error as { body?: { code?: string } })?.body?.code }),
    },
  });
}

let instance: ReturnType<typeof createAuth> | undefined;

export function auth(): ReturnType<typeof createAuth> {
  instance ??= createAuth();
  return instance;
}

export const resetPasswordUrl = (token: string): string => `${env().APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
