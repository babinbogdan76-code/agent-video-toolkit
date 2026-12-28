import type { ApiBody, ApiResult } from "@/server/api/route";

/**
 * Типізований клієнт API. Тип запиту й відповіді береться прямо з маршруту:
 *   import type { POST } from "@/app/api/sales/route";
 *   const sale = await api<typeof POST>("POST", "/api/sales", { body, key });
 */
export type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiProblem {
  code: string;
  message: string;
  fields?: Record<string, string>;
  details?: unknown;
}

/** Сервер відповів відмовою: дію точно не виконано. */
export class ApiError extends Error {
  readonly code: string;
  readonly fields: Record<string, string>;
  readonly details: unknown;

  constructor(
    readonly status: number,
    problem: ApiProblem,
  ) {
    super(problem.message);
    this.name = "ApiError";
    this.code = problem.code;
    this.fields = problem.fields ?? {};
    this.details = problem.details;
  }
}

/** Відповіді немає: зв'язок обірвався або сервер перезапускався. Чи виконано дію, невідомо. */
export class NoResponseError extends Error {
  constructor() {
    super("Немає зв'язку із сервером. Перевірте інтернет і спробуйте ще раз.");
    this.name = "NoResponseError";
  }
}

export interface ApiOptions<H> {
  body?: ApiBody<H>;
  /** Ключ операції: повтор із тим самим ключем не виконає її вдруге. */
  key?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function api<H>(method: ApiMethod, url: string, options: ApiOptions<H> = {}): Promise<ApiResult<H>> {
  const headers = new Headers({ accept: "application/json" });
  if (options.key) headers.set("idempotency-key", options.key);
  if (options.body !== undefined) headers.set("content-type", "application/json");
  return send(url, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: withTimeout(options.signal, options.timeoutMs),
  }) as Promise<ApiResult<H>>;
}

/** Надсилає сам файл тілом запиту: без проміжного кодування і зайвої пам'яті на телефоні. */
export function uploadFile<H>(url: string, file: Blob, headers: Record<string, string> = {}): Promise<ApiResult<H>> {
  return send(url, {
    method: "POST",
    headers: { accept: "application/json", "content-type": file.type || "application/octet-stream", ...headers },
    body: file,
    signal: withTimeout(undefined, 120_000),
  }) as Promise<ApiResult<H>>;
}

/** Файл, який готує сервер. Помилка приходить як звичайна відповідь API, а не як файл із текстом помилки. */
export async function fetchFile(url: string): Promise<File> {
  let response: Response;
  let content: Blob;
  try {
    response = await fetch(url, {
      credentials: "same-origin",
      cache: "no-store",
      signal: withTimeout(undefined, 120_000),
    });
    content = await response.blob();
  } catch {
    throw new NoResponseError();
  }
  if (!response.ok) {
    const problem = await content
      .text()
      .then((text) => (JSON.parse(text) as { error?: ApiProblem }).error)
      .catch(() => undefined);
    throw problem ? new ApiError(response.status, problem) : new NoResponseError();
  }
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
  return new File([content], encoded ? decodeURIComponent(encoded) : "stockflow", { type: content.type });
}

const withTimeout = (signal?: AbortSignal, timeoutMs = 30_000): AbortSignal =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);

async function send(url: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store" });
    payload = await response.json();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new NoResponseError();
  }
  if (response.ok) return payload;
  const problem = (payload as { error?: ApiProblem } | null)?.error;
  // Відповідь 5xx без нашого опису надсилає проміжний сервер, коли застосунок перезапускається.
  if (!problem) throw new NoResponseError();
  throw new ApiError(response.status, problem);
}

export const messageOf = (error: unknown): string =>
  error instanceof ApiError || error instanceof NoResponseError
    ? error.message
    : "Сталася несподівана помилка. Оновіть сторінку і спробуйте ще раз.";

export const isSessionExpired = (error: unknown): boolean => error instanceof ApiError && error.status === 401;
