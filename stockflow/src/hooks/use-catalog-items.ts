"use client";

import { useEffect, useState } from "react";
import type { POST as ItemsRoute } from "@/app/api/catalog/items/route";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { ApiError, api } from "@/lib/api";

const byId = (items: readonly CatalogItem[]): ReadonlyMap<string, CatalogItem> =>
  new Map(items.map((item) => [item.id, item]));

const RETRY_MS = 3_000;

/**
 * Актуальні ціни та залишки для вибраних товарів на вибраному складі.
 * Доки відповідь не прийшла, повертає попередні значення. Початкові дані зі сторінки вдруге не запитує.
 * Якщо зв'язок обірвався, питає ще раз: інакше форма так і лишилася б без залишку.
 */
export function useCatalogItems(
  ids: readonly string[],
  warehouseId: string | null,
  version = 0,
  initial?: readonly CatalogItem[],
): { items: ReadonlyMap<string, CatalogItem>; loading: boolean } {
  const key = `${warehouseId ?? ""}|${version}|${[...ids].sort().join(",")}`;
  const [state, setState] = useState<{ key: string | null; items: ReadonlyMap<string, CatalogItem> }>(() =>
    initial ? { key, items: byId(initial) } : { key: null, items: new Map() },
  );
  const known = state.key === key;
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const list = key.split("|")[2]!.split(",").filter(Boolean);
    if (known || list.length === 0) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    api<typeof ItemsRoute>("POST", "/api/catalog/items", {
      body: { ids: list, warehouse: warehouseId },
      signal: controller.signal,
    })
      .then((items) => setState({ key, items: byId(items) }))
      .catch((error: unknown) => {
        const refused = error instanceof ApiError && error.status < 500;
        if (!refused && !controller.signal.aborted)
          retry = setTimeout(() => setAttempt((count) => count + 1), RETRY_MS);
      });
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [key, known, warehouseId, attempt]);

  return { items: state.items, loading: ids.length > 0 && !known };
}
