"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { z } from "zod";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { type Dec, dec } from "@/lib/decimal";
import { CURRENCIES, type RateTable } from "@/lib/domain/currency";
import { DomainError } from "@/lib/domain/error";
import { type PricedCart, calculateCart, salePriceBase } from "@/lib/domain/pricing";
import { DEVICE_PREFIX, readDevice, writeDevice } from "@/lib/device";
import { typedNumber } from "@/lib/schemas/common";
import { UNITS } from "@/lib/units";

const discountDraft = z.object({ type: z.enum(["PERCENT", "AMOUNT"]), value: z.string().max(20) }).nullable();
export type DiscountDraft = z.output<typeof discountDraft>;

/** Те, що показує рядок кошика. Закупівельної ціни та залишків тут немає: на пристрої вони не зберігаються. */
const cartItem = z.object({
  id: z.uuid(),
  product_id: z.uuid(),
  product_name: z.string(),
  unit: z.enum(UNITS),
  sku: z.string(),
  color: z.string().nullable(),
  size: z.string().nullable(),
  model: z.string().nullable(),
  configuration: z.string().nullable(),
  sale_price: z.string(),
  sale_currency: z.enum(CURRENCIES),
  thumb_id: z.string().nullable(),
});
export type CartItem = z.output<typeof cartItem>;

const cartLine = z.object({ item: cartItem, quantity: z.string().max(20), discount: discountDraft });
export type CartLine = z.output<typeof cartLine>;

const cartState = z.object({
  lines: z.array(cartLine).max(200),
  discount: discountDraft,
  comment: z.string().max(500),
  warehouseId: z.string().nullable(),
});
export type CartState = z.output<typeof cartState>;

export const EMPTY_CART: CartState = { lines: [], discount: null, comment: "", warehouseId: null };

export const toCartItem = (item: CatalogItem | CartItem): CartItem => ({
  id: item.id,
  product_id: item.product_id,
  product_name: item.product_name,
  unit: item.unit,
  sku: item.sku,
  color: item.color,
  size: item.size,
  model: item.model,
  configuration: item.configuration,
  sale_price: item.sale_price,
  sale_currency: item.sale_currency,
  thumb_id: item.thumb_id,
});

export const quantityInCart = (lines: readonly CartLine[], variantId: string): Dec =>
  typedNumber(lines.find((line) => line.item.id === variantId)?.quantity) ?? dec(0);

/** Додає товар або збільшує кількість у наявному рядку. */
export const addToCart = (lines: readonly CartLine[], item: CatalogItem | CartItem, by: Dec): CartLine[] => {
  const quantity = quantityInCart(lines, item.id).plus(by).toFixed();
  return lines.some((line) => line.item.id === item.id)
    ? lines.map((line) => (line.item.id === item.id ? { ...line, quantity } : line))
    : [...lines, { item: toCartItem(item), quantity, discount: null }];
};

export interface CartTotals {
  cart: PricedCart | null;
  /** Ціни одиниць у гривні, у порядку рядків. */
  prices: (Dec | null)[];
  problem: string | null;
}

const discountOf = (draft: DiscountDraft) => {
  const value = typedNumber(draft?.value);
  return draft && value && !value.isZero() ? { type: draft.type, value } : null;
};

/** Той самий розрахунок, що й на сервері: касир бачить точну суму ще до проведення. */
export function priceCart(lines: readonly CartLine[], discount: DiscountDraft, rates: RateTable): CartTotals {
  const prices: (Dec | null)[] = [];
  let problem: string | null = null;
  for (const { item } of lines) {
    try {
      prices.push(salePriceBase(item.sale_price, item.sale_currency, rates));
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      prices.push(null);
      problem = error.message;
    }
  }
  if (problem) return { cart: null, prices, problem };
  try {
    const cart = calculateCart(
      lines.map((line, index) => ({
        quantity: typedNumber(line.quantity) ?? 0,
        unitPrice: prices[index]!,
        discount: discountOf(line.discount),
      })),
      discountOf(discount),
    );
    return { cart, prices, problem: null };
  } catch (error) {
    if (error instanceof DomainError) return { cart: null, prices, problem: error.message };
    throw error;
  }
}

/** Кошик у вигляді, який приймає сервер. */
export const cartPayload = (lines: readonly CartLine[], discount: DiscountDraft) => {
  const plain = (draft: DiscountDraft) => {
    const value = discountOf(draft);
    return value && { type: value.type, value: value.value.toFixed() };
  };
  return {
    items: lines.map((line) => ({ variantId: line.item.id, quantity: line.quantity, discount: plain(line.discount) })),
    discount: plain(discount),
  };
};

const listeners = new Set<() => void>();
const parsed = new Map<string, { raw: string | null; value: CartState }>();

function read(key: string): CartState {
  const raw = readDevice(key) ?? parsed.get(key)?.raw ?? null;
  const known = parsed.get(key);
  if (known && known.raw === raw) return known.value;
  let value = EMPTY_CART;
  try {
    const result = cartState.safeParse(JSON.parse(raw ?? "null"));
    if (result.success) value = result.data;
  } catch {
    // пошкоджений запис: починаємо з порожнього кошика
  }
  parsed.set(key, { raw, value });
  return value;
}

function write(key: string, value: CartState): void {
  const raw = JSON.stringify(value);
  parsed.set(key, { raw, value });
  writeDevice(key, raw);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

export const saleStorage = (tenantId: string, userId: string) => ({
  cart: `${DEVICE_PREFIX}cart:${tenantId}:${userId}`,
  pending: `${DEVICE_PREFIX}sale:${tenantId}:${userId}`,
});

/** Кошик переживає перезавантаження сторінки та зникнення мережі. Після виходу з облікового запису він стирається. */
export function useCart(key: string) {
  const state = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => EMPTY_CART,
  );
  const update = useCallback(
    (change: (state: CartState) => CartState): CartState => {
      const next = change(read(key));
      write(key, next);
      return next;
    },
    [key],
  );
  const clear = useCallback(() => write(key, { ...EMPTY_CART, warehouseId: read(key).warehouseId }), [key]);
  return useMemo(() => ({ state, update, clear }), [state, update, clear]);
}
