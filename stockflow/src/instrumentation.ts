import type { Instrumentation } from "next";

/** Неправильні змінні середовища зупиняють запуск відразу, а не під час першого запиту користувача. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { requireEnv } = await import("@/server/env");
  requireEnv();
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { logger } = await import("@/server/logger");
  // Без рядка запиту і заголовків: у них можуть бути одноразові коди та cookie.
  logger.error("Помилка сторінки", error, {
    path: request.path.split("?")[0],
    method: request.method,
    route: context.routePath,
  });
};
