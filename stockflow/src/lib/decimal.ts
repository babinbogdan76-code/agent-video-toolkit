import Decimal from "decimal.js";

/**
 * Єдиний тип для грошей і кількості. Значення з бази та JSON приходять рядками або власним Decimal Prisma,
 * тому завжди проходять через dec().
 */
export const Dec = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP, toExpNeg: -30, toExpPos: 40 });
export type Dec = Decimal;

export type Numeric = Decimal | string | number | { toString(): string };

export function dec(value: Numeric | null | undefined): Dec {
  if (value === null || value === undefined || value === "") return new Dec(0);
  return new Dec(typeof value === "number" || typeof value === "string" ? value : value.toString());
}

/** Сума в документі: дві цифри після коми. */
export const roundMoney = (value: Numeric): Dec => dec(value).toDecimalPlaces(2);
/** Вартість запасів: чотири цифри після коми. */
export const roundCost = (value: Numeric): Dec => dec(value).toDecimalPlaces(4);
/** Собівартість одиниці: шість цифр після коми. */
export const roundUnitCost = (value: Numeric): Dec => dec(value).toDecimalPlaces(6);
/** Кількість: три цифри після коми. */
export const roundQuantity = (value: Numeric): Dec => dec(value).toDecimalPlaces(3);

export function sum(values: Iterable<Numeric>): Dec {
  let total = new Dec(0);
  for (const value of values) total = total.plus(dec(value));
  return total;
}

export const minDec = (a: Dec, b: Dec): Dec => (a.lessThan(b) ? a : b);
export const maxDec = (first: Dec, ...rest: Dec[]): Dec => rest.reduce((a, b) => (a.greaterThan(b) ? a : b), first);

/** Рядок для JSON і бази без експоненти. */
export const toPlain = (value: Numeric): string => dec(value).toFixed();
