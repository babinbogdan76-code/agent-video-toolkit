"use client";

import { useEffect, useState } from "react";
import type { GET as SearchRoute } from "@/app/api/catalog/search/route";
import { useDebounced } from "@/hooks/use-debounced";
import { api, messageOf } from "@/lib/api";
import type { ApiResult } from "@/server/api/route";

export type CatalogItem = ApiResult<typeof SearchRoute>[number];

interface SearchState {
  key: string | null;
  items: CatalogItem[];
  error: string | null;
}

const LIMIT = "20";
const NOTHING: SearchState = { key: null, items: [], error: null };

/** Швидкий пошук варіантів товару. Порожній запит повертає найходовіші, якщо їх просять (suggest). */
export function useCatalogSearch(
  query: string,
  { warehouseId, enabled, suggest }: { warehouseId?: string | null; enabled: boolean; suggest: boolean },
) {
  const q = useDebounced(query.trim(), 200);
  const params = new URLSearchParams({ q, limit: LIMIT });
  if (warehouseId) params.set("warehouse", warehouseId);
  const key = params.toString();
  const [state, setState] = useState(NOTHING);
  // Перша літера нового пошуку: слово ще набирають, а знайдене попереднього разу вже ні до чого.
  const early = q === "" && !suggest;
  if (early && state !== NOTHING) setState(NOTHING);

  useEffect(() => {
    if (!enabled || early) return;
    const controller = new AbortController();
    api<typeof SearchRoute>("GET", `/api/catalog/search?${key}`, { signal: controller.signal })
      .then((items) => setState({ key, items, error: null }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState((previous) => ({ key, items: previous.items, error: messageOf(error) }));
      });
    return () => controller.abort();
  }, [key, enabled, early]);

  // Попередні результати лишаються на екрані, доки не прийдуть нові: список не блимає.
  return {
    items: state.items,
    error: state.error,
    loading: enabled && (state.key !== key || q !== query.trim()),
    loaded: state.key !== null,
    query: q,
  };
}
