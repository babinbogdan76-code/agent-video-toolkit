/** Готує дані до передачі: Decimal стає рядком (без втрати точності), дата рядком ISO, bigint рядком. */
export function toJson(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toJson);
  if (value instanceof Map) return toJson(Object.fromEntries(value));
  if (value instanceof Set) return toJson([...value]);
  if (typeof (value as { toFixed?: unknown }).toFixed === "function") return (value as { toFixed(): string }).toFixed();
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    const json = toJson(item);
    if (json !== undefined) out[key] = json;
  }
  return out;
}

/** Тип значення після проходження через JSON. */
export type Json<T> = T extends Date | bigint
  ? string
  : T extends { toFixed(digits?: number): string }
    ? T extends number
      ? number
      : string
    : T extends (infer U)[]
      ? Json<U>[]
      : T extends readonly (infer U)[]
        ? readonly Json<U>[]
        : T extends object
          ? { [K in keyof T]: Json<T[K]> }
          : T;

export const json = <T>(value: T): Json<T> => toJson(value) as Json<T>;
