"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { toast } from "sonner";
import type { DELETE as CancelRoute, GET as StatusRoute } from "@/app/api/operations/[key]/route";
import { ApiError, type ApiMethod, NoResponseError, api, isSessionExpired, messageOf } from "@/lib/api";
import { readDevice, writeDevice } from "@/lib/device";
import { newId } from "@/lib/id";
import { noteSaved } from "@/lib/unsaved";
import type { ApiBody, ApiResult } from "@/server/api/route";

interface Attempt<H> {
  key: string;
  url: string;
  body: ApiBody<H> | undefined;
}

export interface ActionOptions<H> {
  /** Операція з ключем: подвійне натискання або повтор після збою не виконає її двічі. */
  idempotent?: boolean;
  /**
   * Ключ сховища на пристрої. Непідтверджена операція переживає перезавантаження сторінки: після повернення
   * застосунок спершу дізнається її долю, а не проводить удруге.
   */
  persist?: string;
  /** Якщо повертає обіцянку, дія зайнята, доки її не виконано: наприклад, завантажуються фото нового товару. */
  onSuccess?: (result: ApiResult<H>) => void | Promise<void>;
  /** Перехід на іншу сторінку після успіху. Викликайте його тут, а не в onSuccess: доки він триває, форма ще на екрані. */
  leave?: (result: ApiResult<H>) => void;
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
  /** Від натискання до миті, коли екран уже показує наслідки: нову сторінку або оновлені дані. */
  pending: boolean;
  /** Зв'язок обірвався під час операції: чи виконано її, ще невідомо. */
  unconfirmed: boolean;
  /** Триває тиха перевірка стану операції. */
  checking: boolean;
  /** Перевіряє, чи сервер уже виконав операцію, і лише якщо ні, надсилає її знову з тим самим ключем. */
  confirm: () => Promise<ApiResult<H> | null>;
  /** Лише питає сервер. Виконану операцію завершує як успішну, невиконану лишає непідтвердженою. */
  verify: () => Promise<ApiResult<H> | null>;
  /** Відмова від повтору: сервер більше не прийме цю операцію. Якщо її вже виконано, покаже результат. */
  abandon: () => Promise<ApiResult<H> | null>;
}

/** Долю операції з'ясовано не до кінця: вона лишається непідтвердженою, крім випадку відмови від повтору. */
class Unsettled extends Error {
  constructor(readonly reason?: unknown) {
    super("Операцію не підтверджено");
  }
}

const CONNECTION = "connection";

export function showProblem(error: unknown): void {
  if (isSessionExpired(error)) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    toast.error(messageOf(error), {
      id: "session",
      duration: 15_000,
      action: { label: "Увійти", onClick: () => window.location.assign(`/login?next=${next}`) },
    });
    return;
  }
  // Кілька спроб без зв'язку дають одне повідомлення, а не стос однакових.
  toast.error(messageOf(error), { id: error instanceof NoResponseError ? CONNECTION : undefined, duration: 8_000 });
}

export const showNoConnection = (): void => showProblem(new NoResponseError());
export function showConnected(): void {
  toast.dismiss(CONNECTION);
  toast.success("З'єднання відновлено");
}

const subscribeStorage = (onChange: () => void): (() => void) => {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
};

/** Дія на сервері: стан виконання, захист від подвійного натискання, повідомлення та безпечний повтор. */
export function useAction<H>(method: ApiMethod, url: string, options: ActionOptions<H> = {}): Action<H> {
  const router = useRouter();
  const { persist } = options;
  const [sending, setSending] = useState(false);
  const [updating, startUpdate] = useTransition();
  const [finished, setFinished] = useState(0);
  const [uncertain, setUncertain] = useState(false);
  const [checking, setChecking] = useState(false);
  const stored = useSyncExternalStore(
    subscribeStorage,
    () => (persist ? readDevice(persist) : null),
    () => null,
  );
  const pending = sending || updating;
  const running = useRef(false);
  // Після відповіді сервера на екрані ще мить стоїть стара форма, і новий дотик провів би операцію вдруге.
  // Тому наступну спробу дозволяє не відповідь, а вже намальований екран.
  useLayoutEffect(() => {
    if (!updating) running.current = false;
  }, [finished, updating]);
  const attempt = useRef<Attempt<H> | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const remember = useCallback(
    (next: Attempt<H> | null) => {
      attempt.current = next;
      if (persist) writeDevice(persist, next && JSON.stringify(next));
    },
    [persist],
  );

  const current = useCallback((): Attempt<H> | null => {
    if (attempt.current || !persist) return attempt.current;
    try {
      attempt.current = JSON.parse(readDevice(persist) ?? "null") as Attempt<H> | null;
    } catch {
      writeDevice(persist, null);
    }
    return attempt.current;
  }, [persist]);

  const perform = useCallback(
    async (work: () => Promise<ApiResult<H>>, silent = false): Promise<ApiResult<H> | null> => {
      if (running.current) return null;
      running.current = true;
      // Тиха перевірка не ховає повідомлення про непідтверджену операцію, інакше воно блимало б.
      (silent ? setChecking : setSending)(true);
      try {
        const result = await work();
        remember(null);
        setUncertain(false);
        const { success, onSuccess, leave, refresh = true } = latest.current;
        if (success) toast.success(typeof success === "function" ? success(result) : success);
        await onSuccess?.(result);
        noteSaved();
        startUpdate(() => {
          leave?.(result);
          if (refresh) router.refresh();
        });
        return result;
      } catch (error) {
        if (error instanceof Unsettled) {
          if (error.reason && !silent) showProblem(error.reason);
          return null;
        }
        const unknown = error instanceof NoResponseError || (error instanceof ApiError && error.status >= 500);
        if (unknown && latest.current.idempotent) {
          setUncertain(true);
          return null;
        }
        // Відмова сервера остаточна: наступна спроба є новою операцією.
        remember(null);
        setUncertain(false);
        const handled = error instanceof ApiError && latest.current.onProblem?.(error);
        if (!handled) showProblem(error);
        return null;
      } finally {
        setFinished((count) => count + 1);
        (silent ? setChecking : setSending)(false);
      }
    },
    [router, remember],
  );

  const send = useCallback(
    (next: Attempt<H>) =>
      api<H>(method, next.url, {
        body: next.body,
        key: latest.current.idempotent ? next.key : undefined,
        timeoutMs: latest.current.timeoutMs,
      }),
    [method],
  );

  const run = useCallback(
    (body?: ApiBody<H>, target: string = url) => {
      if (running.current) return Promise.resolve(null);
      const next: Attempt<H> = { key: newId(), url: target, body };
      remember(next);
      return perform(() => send(next));
    },
    [perform, remember, send, url],
  );

  /** Доки сервер не відповів про стан, ключ зберігається: навіть коли сесія закінчилася і треба ввійти знову. */
  const settle = useCallback(
    (work: (attempt: Attempt<H>) => Promise<ApiResult<H>>, silent?: boolean) => {
      const waiting = current();
      return waiting ? perform(() => work(waiting), silent) : Promise.resolve(null);
    },
    [current, perform],
  );
  const statusOf = useCallback(async ({ key }: Attempt<H>) => {
    const state = await api<typeof StatusRoute>("GET", `/api/operations/${key}`).catch((error: unknown) =>
      Promise.reject(new Unsettled(error)),
    );
    return state.status === "done" ? { response: state.response as ApiResult<H> } : null;
  }, []);

  const confirm = useCallback(
    () => settle(async (waiting) => (await statusOf(waiting))?.response ?? send(waiting)),
    [send, settle, statusOf],
  );
  const verify = useCallback(
    () => settle(async (waiting) => (await statusOf(waiting))?.response ?? Promise.reject(new Unsettled()), true),
    [settle, statusOf],
  );
  const abandon = useCallback(
    () =>
      settle(async ({ key }) => {
        const state = await api<typeof CancelRoute>("DELETE", `/api/operations/${key}`).catch((error: unknown) =>
          Promise.reject(new Unsettled(error)),
        );
        if (state.status === "done") return state.response as ApiResult<H>;
        remember(null);
        setUncertain(false);
        toast.info("Операцію не виконано. Дані можна змінити й надіслати знову.");
        throw new Unsettled();
      }),
    [remember, settle],
  );

  return { run, pending, checking, unconfirmed: !pending && (uncertain || stored !== null), confirm, verify, abandon };
}
