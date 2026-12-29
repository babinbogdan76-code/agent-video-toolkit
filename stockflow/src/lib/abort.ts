/**
 * Сигнал, який скасовує запит за часом або на прохання. AbortSignal.any зробив би це сам, але він з'явився в iOS 17.4,
 * а iPhone 8 та X зупинилися на iOS 16: без нього там не працював би навіть пошук товару в касі.
 */
export function withTimeout(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeout;
  const controller = new AbortController();
  for (const source of [signal, timeout]) {
    if (source.aborted) controller.abort(source.reason);
    else
      source.addEventListener("abort", () => controller.abort(source.reason), {
        once: true,
        signal: controller.signal,
      });
  }
  return controller.signal;
}
