"use client";

import { useRouter } from "next/navigation";
import { createContext, use, useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { toast } from "sonner";
import type { POST } from "@/app/api/inventory/[id]/items/route";
import { useSession } from "@/components/session";
import {
  type CountOutcome,
  type CountQueue,
  type CountState,
  type CountingState,
  NOTHING_COUNTED,
  type PendingCount,
  type Refusal,
  countQueueKey,
  createCountQueue,
} from "@/features/inventory/count-queue";
import { showProblem } from "@/hooks/use-action";
import { isOnline, serverAnswers, useOnline } from "@/hooks/use-online";
import { NoResponseError, api } from "@/lib/api";
import { PRODUCTS_FORMS, formatCount } from "@/lib/format";

/** Сторінка оновлюється не після кожного товару, а коли людина на мить зупинилася. */
const PAUSE_MS = 700;
const TIMEOUT_MS = 10_000;

export interface Counting extends CountingState {
  /** Те саме, що в полях вище, але на цю мить, а не на мить останнього малювання: для подій після await. */
  current: () => CountingState;
  /** Коли просили свіжі дані сторінки: відповіді сервера, старші за них, більше не потрібні. */
  refreshedAt: number;
  /** Є незаписане, або сторінка ще не показує щойно записаного. */
  unsettled: boolean;
  count: (operation: Pick<PendingCount, "item" | "mode" | "quantity" | "before">) => Promise<CountOutcome>;
  write: CountQueue["write"];
  replace: CountQueue["replace"];
}

const CountingContext = createContext<Counting | null>(null);

export function useCounting(): Counting {
  const counting = use(CountingContext);
  if (!counting) throw new Error("useCounting працює лише на сторінках інвентаризації");
  return counting;
}

async function sendCount(
  countId: string,
  { key, item, mode, quantity, before, at }: PendingCount,
): Promise<CountState> {
  const post = () =>
    api<typeof POST>("POST", `/api/inventory/${countId}/items`, {
      key,
      body: { variantId: item.id, mode, quantity, before, ago: Math.max(0, Math.floor((Date.now() - at) / 1000)) },
      timeoutMs: TIMEOUT_MS,
    });
  const saved = await post().catch((error: unknown) => {
    // Зв'язок моргнув. Ключ той самий, тож записане з першого разу сервер удруге не запише.
    if (error instanceof NoResponseError && isOnline()) return post();
    throw error;
  });
  return { expected: saved.expected_quantity, counted: saved.counted_quantity };
}

function showRefusals(refusals: Refusal[]): void {
  if (refusals.length === 1) {
    showProblem(refusals[0]!.error);
    return;
  }
  toast.error(`Не записано ${formatCount(refusals.length, PRODUCTS_FORMS)}. Порахуйте ще раз`, {
    description: (
      <ul className="grid grid-cols-1 gap-1">
        {refusals.map(({ item, error }) => (
          <li key={item.id}>{error.message}</li>
        ))}
      </ul>
    ),
    duration: 30_000,
    closeButton: true,
  });
}

/**
 * Лічба на цьому пристрої, спільна для списку товарів і підсумку: запис, розпочатий на одній сторінці, завершується
 * і тоді, коли людина вже відкрила іншу.
 */
export function CountingProvider({ countId, children }: { countId: string; children: React.ReactNode }) {
  const { tenantId, userId } = useSession();
  const router = useRouter();
  const online = useOnline();
  const [queue] = useState(() =>
    createCountQueue({
      storageKey: countQueueKey(userId, tenantId, countId),
      send: (operation) => sendCount(countId, operation),
      onRefused: showRefusals,
      onInterrupted: (error) => {
        // Про незаписане через обрив зв'язку каже сама сторінка, доки його не запишуть.
        if (!(error instanceof NoResponseError)) showProblem(error);
      },
    }),
  );
  const state = useSyncExternalStore(queue.subscribe, queue.state, () => NOTHING_COUNTED);
  const [refreshedAt, setRefreshedAt] = useState(0);
  const [refreshing, startRefresh] = useTransition();
  const { answeredAt } = state;
  const stale = answeredAt > refreshedAt;
  const idle = state.writing.length === 0;

  useEffect(() => {
    if (!stale || !idle || !online) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      // Невдале оновлення замінило б список сторінкою «Немає інтернету», тому спершу питаємо сервер.
      void serverAnswers(controller.signal).then((answered) => {
        if (!answered) return;
        setRefreshedAt(Date.now());
        startRefresh(() => router.refresh());
      });
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [stale, idle, online, answeredAt, router]);

  return (
    <CountingContext
      value={{
        ...state,
        current: queue.state,
        refreshedAt,
        unsettled: state.pending.length > 0 || stale || refreshing,
        count: async (operation) => {
          queue.add(operation);
          if (!isOnline()) return "unsaved";
          return (await queue.write([operation.item.id]))[0]!;
        },
        write: queue.write,
        replace: queue.replace,
      }}
    >
      {children}
    </CountingContext>
  );
}
