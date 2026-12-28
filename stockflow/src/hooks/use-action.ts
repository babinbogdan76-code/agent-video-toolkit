"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { GET as OperationRoute } from "@/app/api/operations/[key]/route";
import { ApiError, type ApiMethod, NoResponseError, api, isSessionExpired, messageOf } from "@/lib/api";
import { newId } from "@/lib/id";
import type { ApiBody, ApiResult } from "@/server/api/route";

interface Attempt<H> {
  key: string;
  url: string;
  body: ApiBody<H> | undefined;
}

export interface ActionOptions<H> {
  /** Операція з ключем: подвійне натискання або повтор після збою не виконає її двічі. */
  idempotent?: boolean;
  onSuccess?: (result: ApiResult<H>) => void;
  /** Поверніть true, якщо помилку вже показано: загальне повідомлення не з'явиться. */
  onProblem?: (error: ApiError) => boolean | void;
  /** Текст повідомлення про успіх. */
  success?: string | ((result: ApiResult<H>) => string);
  /** Оновити дані сторінки після успіху. */
  refresh?: boolean;
  timeoutMs?: number;
}

export interface Action<H> {
  run: (body?: ApiBody<H>, url?: string) => Promise<ApiResult<H> | null>;
  pending: boolean;
  /** Зв'язок обірвався під час операції: чи виконано її, ще невідомо. */
  unconfirmed: boolean;
  /** Перевіряє, чи сервер уже виконав операцію, і лише якщо ні, надсилає її знову з тим самим ключем. */
  confirm: () => Promise<ApiResult<H> | null>;
  discard: () => void;
}

export function showProblem(error: unknown): void {
  if (isSessionExpired(error)) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    toast.error(messageOf(error), { id: "session", duration: 15_000, action: { label: "Увійти", onClick: () => window.location.assign(`/login?next=${next}`) } });
    return;
  }
  toast.error(messageOf(error), { duration: 8_000 });
}

/** Дія на сервері: стан виконання, захист від подвійного натискання, повідомлення та безпечний повтор. */
export function useAction<H>(method: ApiMethod, url: string, options: ActionOptions<H> = {}): Action<H> {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const running = useRef(false);
  const attempt = useRef<Attempt<H> | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const perform = useCallback(
    async (work: () => Promise<ApiResult<H>>): Promise<ApiResult<H> | null> => {
      if (running.current) return null;
      running.current = true;
      setPending(true);
      try {
        const result = await work();
        attempt.current = null;
        setUnconfirmed(false);
        const { success, onSuccess, refresh = true } = latest.current;
        if (success) toast.success(typeof success === "function" ? success(result) : success);
        onSuccess?.(result);
        if (refresh) router.refresh();
        return result;
      } catch (error) {
        const uncertain = error instanceof NoResponseError || (error instanceof ApiError && error.status >= 500);
        if (uncertain && latest.current.idempotent) {
          setUnconfirmed(true);
          return null;
        }
        // Відмова сервера остаточна: наступна спроба є новою операцією.
        attempt.current = null;
        setUnconfirmed(false);
        const handled = error instanceof ApiError && latest.current.onProblem?.(error);
        if (!handled) showProblem(error);
        return null;
      } finally {
        running.current = false;
        setPending(false);
      }
    },
    [router],
  );

  const send = useCallback(
    (next: Attempt<H>) =>
      api<H>(method, next.url, { body: next.body, key: latest.current.idempotent ? next.key : undefined, timeoutMs: latest.current.timeoutMs }),
    [method],
  );

  const run = useCallback(
    (body?: ApiBody<H>, target: string = url) => {
      const next: Attempt<H> = { key: newId(), url: target, body };
      if (!running.current) attempt.current = next;
      return perform(() => send(next));
    },
    [perform, send, url],
  );

  const confirm = useCallback(() => {
    const current = attempt.current;
    if (!current) return Promise.resolve(null);
    return perform(async () => {
      const state = await api<typeof OperationRoute>("GET", `/api/operations/${current.key}`);
      return state.status === "done" ? (state.response as ApiResult<H>) : send(current);
    });
  }, [perform, send]);

  const discard = useCallback(() => {
    attempt.current = null;
    setUnconfirmed(false);
  }, []);

  return { run, pending, unconfirmed, confirm, discard };
}
