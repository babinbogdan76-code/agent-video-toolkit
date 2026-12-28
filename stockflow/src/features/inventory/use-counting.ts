"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { GET as ItemsRoute, POST as CountRoute } from "@/app/api/inventory/[id]/items/route";
import { showProblem } from "@/hooks/use-action";
import { NoResponseError, api } from "@/lib/api";
import { formatQuantity } from "@/lib/format";
import type { Unit } from "@/lib/units";

export interface CountState {
  expected: string;
  counted: string | null;
}

/** Мінімум, потрібний для запису: рядок списку і товар зі сканера мають різну будову. */
export interface Countable {
  id: string;
  name: string;
  sku: string;
  unit: Unit;
}

export interface Counting {
  stateOf: (variantId: string) => CountState | undefined;
  isSaving: (variantId: string) => boolean;
  /** null повертає товар до непорахованих. add додає до вже записаного. */
  count: (item: Countable, quantity: string | null, mode?: "set" | "add") => Promise<CountState | null>;
}

/**
 * Записи йдуть строго по черзі, тому швидкі натискання не обженуть одне одного дорогою до сервера.
 * Сторінка оновлюється не після кожного товару, а коли людина на мить зупинилася.
 */
export function useCounting(countId: string, items: readonly { variant_id: string }[]): Counting {
  const router = useRouter();
  const [results, setResults] = useState<ReadonlyMap<string, CountState & { at: number }>>(new Map());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [refreshedAt, setRefreshedAt] = useState(0);
  const [seen, setSeen] = useState(items);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Прийшли свіжі дані: лишаються тільки відповіді, новіші за запит на оновлення.
  if (seen !== items) {
    setSeen(items);
    setResults(new Map([...results].filter(([, result]) => result.at > refreshedAt)));
  }

  const store = (variantId: string, state: CountState): CountState => {
    setResults((all) => new Map(all).set(variantId, { ...state, at: Date.now() }));
    return state;
  };
  const refreshSoon = (): void => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setRefreshedAt(Date.now());
      router.refresh();
    }, 700);
  };

  const send = async (item: Countable, quantity: string | null, mode: "set" | "add"): Promise<CountState | null> => {
    try {
      const saved = await api<typeof CountRoute>("POST", `/api/inventory/${countId}/items`, {
        body: { variantId: item.id, quantity, mode },
      });
      return store(item.id, { expected: saved.expected_quantity, counted: saved.counted_quantity });
    } catch (error) {
      if (!(error instanceof NoResponseError)) {
        showProblem(error);
        return null;
      }
      // Відповідь загубилася: чи записано кількість, знає лише сервер.
      const actual = await api<typeof ItemsRoute>(
        "GET",
        `/api/inventory/${countId}/items?q=${encodeURIComponent(item.sku)}`,
      )
        .then((list) => list.items.find((row) => row.variant_id === item.id))
        .catch(() => undefined);
      if (actual) {
        store(item.id, { expected: actual.expected_quantity, counted: actual.counted_quantity });
        toast.warning(
          `Зв'язок обривався. ${item.name}: ${actual.counted_quantity === null ? "ще не пораховано" : `записано ${formatQuantity(actual.counted_quantity, item.unit)}`}.`,
          { duration: 9_000 },
        );
      } else {
        toast.error(
          `Немає зв'язку, тому невідомо, чи записалася кількість. Коли інтернет з'явиться, перевірте: ${item.name}.`,
          { duration: 12_000 },
        );
      }
      return null;
    }
  };

  const count: Counting["count"] = (item, quantity, mode = "set") => {
    setSaving((all) => new Set(all).add(item.id));
    const done = queue.current.then(() => send(item, quantity, mode));
    queue.current = done;
    void done.finally(() => {
      setSaving((all) => new Set([...all].filter((id) => id !== item.id)));
      refreshSoon();
    });
    return done;
  };

  return { stateOf: (variantId) => results.get(variantId), isSaving: (variantId) => saving.has(variantId), count };
}
