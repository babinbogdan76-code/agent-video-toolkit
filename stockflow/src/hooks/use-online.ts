"use client";

import { useSyncExternalStore } from "react";
import { withTimeout } from "@/lib/abort";

const RETRY_MS = 1_500;
/** Телефон сам каже, що мережі немає: майже напевно так і є, тож питаємо рідше. */
const NO_NETWORK_RETRY_MS = 5_000;
const ANSWER_MS = 5_000;
/** Телефон щойно розблокували, і мережа ще прокидається: перша невдача нічого не означає. */
const WAKE_MS = 5_000;

/** Версія StockFlow, яку сервер назвав востаннє. */
let serverVersion: string | undefined;

// Мережа готелю чи кафе відповідає власною сторінкою входу: без версії StockFlow це не наш сервер.
const answers = (signal: AbortSignal): Promise<boolean> =>
  fetch("/api/health", {
    cache: "no-store",
    signal: withTimeout(ANSWER_MS, signal),
  })
    .then(async (response) => {
      const { version } = (await response.json()) as { version?: string };
      if (response.ok) serverVersion = version;
      return response.ok && version !== undefined;
    })
    .catch(() => false);

/** На сервері вже інша версія StockFlow, ніж на екрані. */
export const isOutdated = (): boolean =>
  serverVersion !== undefined && serverVersion !== document.documentElement.dataset.version;

/** Чекає, доки сервер відповість. false означає, що чекати вже не треба. */
export async function serverAnswers(signal: AbortSignal, retryMs = RETRY_MS): Promise<boolean> {
  while (!signal.aborted) {
    if (await answers(signal)) return !signal.aborted;
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
  return false;
}

/**
 * Чи є зв'язок із сервером. Браузер помиляється в обидва боки: каже про мережу раніше, ніж вона починає працювати, а
 * через VPN чи після сну телефона вважає, що мережі немає, хоча сервер відповідає. Тому його події лише підказують, коли
 * перевірити, а вирішує відповідь сервера: через помилку браузера не можна лишити людину без продажу.
 */
let connected = true;
let waiting: AbortController | null = null;
const listeners = new Set<() => void>();

export const isOnline = (): boolean => connected;

function change(next: boolean): void {
  if (connected === next) return;
  connected = next;
  for (const listener of listeners) listener();
}

async function waitForServer(): Promise<void> {
  waiting?.abort();
  waiting = new AbortController();
  if (await serverAnswers(waiting.signal, navigator.onLine ? RETRY_MS : NO_NETWORK_RETRY_MS)) change(true);
}

function lost(): void {
  change(false);
  void waitForServer();
}

/** Перевіряє зв'язок просто зараз. Якщо сервер так і не відповів, застосунок каже, що інтернету немає, і чекає далі сам. */
export async function checkConnection(): Promise<boolean> {
  if (!connected) return false;
  if (await serverAnswers(withTimeout(WAKE_MS))) return true;
  lost();
  return false;
}

let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  window.addEventListener("offline", lost);
  window.addEventListener("online", () => {
    if (!connected) void waitForServer();
  });
  // Сторінку щойно віддав сервер, тому спершу перевіряємо, а вже тоді кажемо, що зв'язку немає.
  if (!navigator.onLine)
    void answers(new AbortController().signal).then((answered) => {
      if (!answered) lost();
    });
}

function subscribe(listener: () => void): () => void {
  listen();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useOnline = (): boolean => useSyncExternalStore(subscribe, isOnline, () => true);
