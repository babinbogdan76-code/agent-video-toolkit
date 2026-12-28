import { type Dec, type Numeric, dec } from "@/lib/decimal";
import { DomainError } from "@/lib/domain/error";

export const CURRENCIES = ["UAH", "USD", "EUR", "CNY"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** Скільки одиниць базової валюти коштує одиниця кожної валюти. Для базової завжди 1. */
export type RateTable = Partial<Record<Currency, Numeric | null>>;

export function rateOf(rates: RateTable, currency: Currency): Dec {
  const rate = dec(rates[currency]);
  if (rate.lessThanOrEqualTo(0))
    throw new DomainError(`Не вказано курс ${currency}. Додайте його в налаштуваннях.`, "exchangeRate");
  return rate;
}

export const convert = (amount: Numeric, from: Currency, to: Currency, rates: RateTable): Dec =>
  from === to ? dec(amount) : dec(amount).times(rateOf(rates, from)).div(rateOf(rates, to));
