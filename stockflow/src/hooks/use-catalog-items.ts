"use client";

import { useEffect, useState } from "react";
import type { POST as ItemsRoute } from "@/app/api/catalog/items/route";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { api } from "@/lib/api";

const byId = (items: readonly CatalogItem[]): ReadonlyMap<string, CatalogItem> =>
  new Map(items.map((item) => [item.id, item]));

/**
 * Актуальні ціни та залишки для вибраних товарів на вибраному складі.
 * Доки відповідь не прийшла, повертає попередні значення. Початкові дані зі сторінки вдруге не запитує.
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

  useEffect(() => {
    const list = key.split("|")[2]!.split(",").filter(Boolean);
    if (known || list.length === 0) return;
    const controller = new AbortController();
    api<typeof ItemsRoute>("POST", "/api/catalog/items", {
      body: { ids: list, warehouse: warehouseId },
      signal: controller.signal,
    })
      .then((items) => setState({ key, items: byId(items) }))
      .catch(() => {
        // Без мережі лишаються попередні значення: сервер однаково перевірить усе ще раз під час проведення.
      });
    return () => controller.abort();
  }, [key, known, warehouseId]);

  return { items: state.items, loading: ids.length > 0 && !known };
}
