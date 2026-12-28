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

/** Швидкий пошук варіантів товару. Порожній запит повертає найходовіші. */
export function useCatalogSearch(
  query: string,
  options: { warehouseId?: string | null; enabled?: boolean; limit?: number },
) {
  const { warehouseId, enabled = true, limit = 20 } = options;
  const q = useDebounced(query.trim(), 200);
  const params = new URLSearchParams({ q, limit: String(limit) });
  if (warehouseId) params.set("warehouse", warehouseId);
  const key = params.toString();
  const [state, setState] = useState<SearchState>({ key: null, items: [], error: null });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    api<typeof SearchRoute>("GET", `/api/catalog/search?${key}`, { signal: controller.signal })
      .then((items) => setState({ key, items, error: null }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState((previous) => ({ key, items: previous.items, error: messageOf(error) }));
      });
    return () => controller.abort();
  }, [key, enabled]);

  // Попередні результати лишаються на екрані, доки не прийдуть нові: список не блимає.
  return {
    items: state.items,
    error: state.error,
    loading: enabled && (state.key !== key || q !== query.trim()),
    loaded: state.key !== null,
    query: q,
  };
}
