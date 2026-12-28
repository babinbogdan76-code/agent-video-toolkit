import "server-only";
import { type NextRequest, NextResponse, after } from "next/server";
import type { ZodType, z } from "zod";
import { isUuid } from "@/lib/id";
import type { PermissionKey } from "@/lib/permissions";
import "@/lib/schemas/locale";
import { type Json, toJson } from "@/server/api/json";
import { auth } from "@/server/auth/auth";
import { type RequestContext, type SessionUser, assertCan, loadContext } from "@/server/auth/context";
import { env } from "@/server/env";
import { AppError, toAppError } from "@/server/errors";
import { logger } from "@/server/logger";
import { type RateLimitRule, consumeRateLimit } from "@/server/rate-limit";

const JSON_LIMIT = 1_000_000;

export interface RequestInfo {
  ip: string;
  userAgent?: string;
}

interface Args<P, B, Q, C> {
  ctx: C;
  params: P;
  body: B;
  query: Q;
  /** Ключ операції з заголовка Idempotency-Key. Порожній лише тоді, коли маршрут його не вимагає. */
  operationKey: string;
  request: NextRequest;
  info: RequestInfo;
  /** Заголовки, які треба додати до відповіді (наприклад, cookie сеансу). */
  responseHeaders: Headers;
}

interface Options<B, Q> {
  body?: ZodType<B>;
  query?: ZodType<Q>;
  /** Операція, яку не можна виконати двічі: потрібен заголовок Idempotency-Key. */
  idempotent?: boolean;
  /** Обмеження частоти на користувача (або на IP для публічних маршрутів). */
  rateLimit?: RateLimitRule;
  /** Найбільший розмір тіла запиту в байтах. */
  maxBytes?: number;
}

type Handler<T, B> = ((
  request: NextRequest,
  context: { params: Promise<Record<string, string>> },
) => Promise<Response>) & {
  /** Типи запиту й відповіді для клієнта (див. src/lib/api.ts). Під час виконання не існують. */
  readonly __types?: { result: T; body: B };
};

export type ApiResult<H> = H extends { readonly __types?: { result: infer T } } ? Json<Awaited<T>> : never;
export type ApiBody<H> = H extends { readonly __types?: { body: infer B } } ? B : never;

/**
 * Маршрут, доступний лише учаснику організації.
 * Порядок перевірок: походження запиту, сеанс, дозвіл, частота, вхідні дані. Лише потім виконується дія.
 */
export function apiRoute<T, BS extends ZodType = ZodType<undefined>, QS extends ZodType = ZodType<undefined>>(
  options: Omit<Options<z.output<BS>, z.output<QS>>, "body" | "query"> & {
    permission: PermissionKey | readonly PermissionKey[] | null;
    body?: BS;
    query?: QS;
    /** Назва дії для сповіщення «Помилка операції», якщо сталася несподівана помилка. */
    failureTitle?: string;
  },
  handler: (args: Args<Record<string, string>, z.output<BS>, z.output<QS>, RequestContext>) => Promise<T>,
): Handler<T, z.input<BS>> {
  return async (request, { params }) => {
    let ctx: RequestContext | null = null;
    const responseHeaders = new Headers();
    try {
      const info = requestInfo(request);
      assertSameOrigin(request);
      const user = await readSession(request, responseHeaders);
      if (!user) throw new AppError("UNAUTHENTICATED", "Сеанс завершено. Увійдіть знову.");
      ctx = await loadContext(user);
      if (!ctx) throw new AppError("FORBIDDEN", "У вас немає доступу до жодної організації.");
      ctx.request = info;
      if (options.permission) assertCan(ctx, ...[options.permission].flat());
      if (options.rateLimit) await consumeRateLimit(options.rateLimit, ctx.userId);
      const parsed = await parseInput(request, options as Options<z.output<BS>, z.output<QS>>);
      const result = await handler({ ctx, params: checkIds(await params), request, info, responseHeaders, ...parsed });
      return respond(result, responseHeaders);
    } catch (error) {
      return fail(
        error,
        request,
        responseHeaders,
        ctx && options.failureTitle ? { ctx, title: options.failureTitle } : null,
      );
    }
  };
}

/** Публічний маршрут: вхід, реєстрація, відновлення пароля, запрошення. */
export function publicRoute<T, BS extends ZodType = ZodType<undefined>, QS extends ZodType = ZodType<undefined>>(
  options: Omit<Options<z.output<BS>, z.output<QS>>, "body" | "query"> & {
    body?: BS;
    query?: QS;
    /** Лише для тих, хто увійшов. */ signedIn?: boolean;
  },
  handler: (args: Args<Record<string, string>, z.output<BS>, z.output<QS>, SessionUser | null>) => Promise<T>,
): Handler<T, z.input<BS>> {
  return async (request, { params }) => {
    const responseHeaders = new Headers();
    try {
      const info = requestInfo(request);
      assertSameOrigin(request);
      if (options.rateLimit) await consumeRateLimit(options.rateLimit, info.ip);
      const ctx = await readSession(request, responseHeaders);
      if (options.signedIn && !ctx) throw new AppError("UNAUTHENTICATED", "Сеанс завершено. Увійдіть знову.");
      const parsed = await parseInput(request, options as Options<z.output<BS>, z.output<QS>>);
      const result = await handler({ ctx, params: checkIds(await params), request, info, responseHeaders, ...parsed });
      return respond(result, responseHeaders);
    } catch (error) {
      return fail(error, request, responseHeaders, null);
    }
  };
}

/** Маршрут для будь-якого користувача, який увійшов, навіть якщо він ще не має організації. */
export function userRoute<T, BS extends ZodType = ZodType<undefined>>(
  options: Omit<Options<z.output<BS>, undefined>, "body" | "query"> & { body?: BS },
  handler: (args: Args<Record<string, string>, z.output<BS>, undefined, SessionUser>) => Promise<T>,
): Handler<T, z.input<BS>> {
  return publicRoute({ ...options, signedIn: true }, ({ ctx, ...args }) =>
    handler({ ...args, ctx: ctx!, query: undefined }),
  );
}

export function requestInfo(request: NextRequest): RequestInfo {
  return {
    // X-Real-IP перезаписує проксі Railway, тому підробити його ззовні не можна.
    ip: request.headers.get("x-real-ip") ?? "local",
    userAgent: request.headers.get("user-agent") ?? undefined,
  };
}

/**
 * Захист від CSRF на додачу до SameSite cookie: змінювати дані можна лише зі сторінок самого застосунку.
 * Чужий сайт не може підробити Origin, а без нього запит на зміну відхиляється.
 */
function assertSameOrigin(request: NextRequest): void {
  if (request.method === "GET" || request.method === "HEAD") return;
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (origin) {
    try {
      if (new URL(origin).host === host || origin === env().APP_URL) return;
    } catch {
      // нечитабельний Origin відхиляється нижче
    }
  }
  throw new AppError("FORBIDDEN", "Запит відхилено: його надіслано не зі сторінки StockFlow.");
}

async function readSession(request: NextRequest, responseHeaders: Headers): Promise<SessionUser | null> {
  const { response: session, headers } = await auth().api.getSession({ headers: request.headers, returnHeaders: true });
  forwardCookies(headers, responseHeaders);
  if (!session) return null;
  return {
    sessionId: session.session.id,
    userId: session.user.id,
    name: session.user.name,
    email: session.user.email,
    activeTenantId: session.session.activeTenantId ?? null,
  };
}

export function forwardCookies(from: Headers, to: Headers): void {
  for (const cookie of from.getSetCookie()) to.append("set-cookie", cookie);
}

async function parseInput<B, Q>(
  request: NextRequest,
  options: Options<B, Q>,
): Promise<{ body: B; query: Q; operationKey: string }> {
  const operationKey = request.headers.get("idempotency-key") ?? "";
  if (options.idempotent && !isUuid(operationKey)) {
    throw new AppError("VALIDATION", "Не вказано ключ операції. Оновіть сторінку і спробуйте ще раз.");
  }
  let body = undefined as B;
  if (options.body) {
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      throw new AppError("VALIDATION", "Очікувався запит у форматі JSON.");
    }
    const text = new TextDecoder().decode(await readLimited(request, options.maxBytes ?? JSON_LIMIT));
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new AppError("VALIDATION", "Запит має неправильний формат.");
    }
    body = parseWith(options.body, raw);
  }
  const query = options.query
    ? parseWith(options.query, Object.fromEntries(request.nextUrl.searchParams))
    : (undefined as Q);
  return { body, query, operationKey };
}

export function parseWith<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) fields[issue.path.join(".")] ??= issue.message;
  throw new AppError("VALIDATION", parsed.error.issues[0]?.message ?? "Перевірте введені дані.", { fields });
}

/** Читає тіло частинами і зупиняється, щойно перевищено дозволений розмір. */
export async function readLimited(request: Request, limit: number): Promise<Uint8Array> {
  const tooLarge = (): AppError =>
    new AppError("VALIDATION", `Завеликий запит: дозволено до ${Math.floor(limit / 1_000_000) || 1} МБ.`);
  if (Number(request.headers.get("content-length") ?? 0) > limit) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * Усі параметри шляху з назвою id або *Id є UUID: інше значення означає, що запису немає.
 * Для маршруту без параметрів Next.js передає undefined.
 */
function checkIds(params: Record<string, string> | undefined): Record<string, string> {
  if (!params) return {};
  for (const [name, value] of Object.entries(params)) {
    if (/^id$|Id$/.test(name) && !isUuid(value)) throw new AppError("NOT_FOUND", "Запис не знайдено.");
  }
  return params;
}

function respond(result: unknown, headers: Headers): Response {
  if (result instanceof Response) {
    for (const cookie of headers.getSetCookie()) result.headers.append("set-cookie", cookie);
    return result;
  }
  headers.set("cache-control", "no-store");
  return NextResponse.json(toJson(result ?? { ok: true }), { headers });
}

function fail(
  error: unknown,
  request: NextRequest,
  headers: Headers,
  failure: { ctx: RequestContext; title: string } | null,
): Response {
  const known = toAppError(error);
  if (known.code === "INTERNAL" || known.code === "UNAVAILABLE") {
    const requestId = request.headers.get("x-railway-request-id") ?? undefined;
    logger.error("Помилка обробки запиту", error, {
      path: request.nextUrl.pathname,
      method: request.method,
      requestId,
    });
    if (failure) {
      after(async () => {
        const { notifyFailure } = await import("@/server/services/notifications");
        await notifyFailure(failure.ctx, failure.title, known.message).catch((e: unknown) =>
          logger.error("Не вдалося створити сповіщення про помилку", e),
        );
      });
    }
  }
  headers.set("cache-control", "no-store");
  if (known.extra.retryAfter) headers.set("retry-after", String(known.extra.retryAfter));
  return NextResponse.json(
    {
      error: {
        code: known.code,
        message: known.message,
        fields: known.extra.fields,
        details: toJson(known.extra.details),
      },
    },
    { status: known.status, headers },
  );
}
