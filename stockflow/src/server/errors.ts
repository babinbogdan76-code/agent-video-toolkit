import { Prisma } from "@/generated/prisma/client";
import { DomainError } from "@/lib/domain/error";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "CONFLICT"
  | "INSUFFICIENT_STOCK"
  | "PRICE_CHANGED"
  | "RATE_LIMITED"
  | "NOT_CONFIGURED"
  | "UNAVAILABLE"
  | "INTERNAL";

const STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 422,
  CONFLICT: 409,
  INSUFFICIENT_STOCK: 409,
  PRICE_CHANGED: 409,
  RATE_LIMITED: 429,
  NOT_CONFIGURED: 503,
  UNAVAILABLE: 503,
  INTERNAL: 500,
};

/** Очікувана помилка: її текст можна показати користувачеві. */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly extra: { fields?: Record<string, string>; details?: unknown; retryAfter?: number } = {},
  ) {
    super(message);
    this.name = "AppError";
    this.status = STATUS[code];
  }
}

export const notFound = (what = "Запис"): AppError => new AppError("NOT_FOUND", `${what} не знайдено.`);
export const invalid = (message: string, fields?: Record<string, string>): AppError =>
  new AppError("VALIDATION", message, { fields });
export const conflict = (message: string, fields?: Record<string, string>): AppError =>
  new AppError("CONFLICT", message, { fields });

interface DatabaseProblem {
  code?: string;
  constraint?: string;
  text: string;
}

/** Дістає код PostgreSQL і назву обмеження незалежно від того, як саме Prisma загорнула помилку. */
export function databaseProblem(error: unknown): DatabaseProblem | null {
  if (!(error instanceof Error)) return null;
  const text = `${error.message}\n${safeJson((error as { meta?: unknown }).meta)}\n${safeJson((error as { cause?: unknown }).cause)}`;
  const known = error instanceof Prisma.PrismaClientKnownRequestError;
  const pg = /"(?:originalCode|code)":"([0-9A-Z]{5})"/.exec(text)?.[1] ?? (error as { code?: string }).code;
  if (!known && !pg && !(error instanceof Prisma.PrismaClientUnknownRequestError)) return null;
  const constraint =
    /constraint(?: \\?"|":\s*\{?"?(?:index|name)?"?:?"?)([a-z0-9_]+)/i.exec(text)?.[1] ??
    /"constraint":"([a-z0-9_]+)"/i.exec(text)?.[1];
  return { code: known ? (pg ?? error.code) : pg, constraint, text };
}

function safeJson(value: unknown): string {
  if (value === undefined) return "";
  try {
    return JSON.stringify(value, (_key, v: unknown) => (v instanceof Error ? { ...v, message: v.message } : v)) ?? "";
  } catch {
    return "";
  }
}

const UNIQUE_MESSAGES: [match: string, field: string, message: string][] = [
  ["sku", "sku", "Товар із таким артикулом уже є."],
  ["barcode", "barcode", "Цей штрихкод уже використовується іншим товаром."],
  ["categories_name", "name", "Категорія з такою назвою вже є."],
  ["suppliers_name", "name", "Постачальник із такою назвою вже є."],
  ["warehouses_name", "name", "Склад із такою назвою вже є."],
  ["expense_categories_name", "name", "Така категорія витрат уже є."],
  ["memberships", "email", "Цей користувач уже є в організації."],
];

/** Перетворює будь-яку помилку на безпечну для показу. Невідомі повертаються як INTERNAL без подробиць. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof DomainError)
    return invalid(error.message, error.field ? { [error.field]: error.message } : undefined);

  const problem = databaseProblem(error);
  if (problem) {
    const { code, text } = problem;
    if (text.includes("stock_balances_non_negative") || text.includes("Недостатній залишок")) {
      return new AppError("INSUFFICIENT_STOCK", "Недостатньо товару на складі. Оновіть кошик і спробуйте ще раз.");
    }
    if (code === "P2002" || code === "23505") {
      const known = UNIQUE_MESSAGES.find(([match]) => text.includes(match));
      return known ? conflict(known[2], { [known[1]]: known[2] }) : conflict("Такий запис уже існує.");
    }
    if (code === "P2003" || code === "23503" || code === "23001") {
      return conflict("Запис пов'язаний з іншими даними, тому дію виконати не можна.");
    }
    if (code === "P2025") return notFound();
    if (code === "55P03" || code === "40P01" || code === "40001" || code === "P2034") {
      return new AppError("UNAVAILABLE", "Цей товар зараз оформлює інший працівник. Спробуйте ще раз.");
    }
    if (code === "57014") return new AppError("UNAVAILABLE", "Операція тривала надто довго. Спробуйте ще раз.");
  }
  if (isConnectionError(error)) {
    return new AppError("UNAVAILABLE", "База даних тимчасово недоступна. Спробуйте ще раз за хвилину.");
  }
  return new AppError("INTERNAL", "Сталася помилка на сервері. Спробуйте ще раз.");
}

export function isConnectionError(error: unknown): boolean {
  const text =
    error instanceof Error ? `${error.name} ${error.message} ${(error as { code?: string }).code ?? ""}` : "";
  return /P1001|P1002|P1008|P1017|P2024|P2028|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|Connection terminated|terminating connection|connection error and is not queryable|Client was closed|timeout exceeded when trying to connect|DatabaseNotReachable|SocketTimeout|the database system is/i.test(
    text,
  );
}
