import { type Dec, type Numeric, dec } from "@/lib/decimal";

/** Відсоток або null, коли ділити немає на що: інтерфейс показує риску, а не вигадане число. */
const percent = (part: Dec, whole: Dec): Dec | null =>
  whole.lessThanOrEqualTo(0) ? null : part.div(whole).times(100).toDecimalPlaces(2);

/** Націнка: на скільки відсотків ціна більша за собівартість. */
export const markup = (price: Numeric, cost: Numeric): Dec | null => percent(dec(price).minus(dec(cost)), dec(cost));

/** Маржинальність: яка частка ціни (або виручки) залишається після собівартості. */
export const margin = (revenue: Numeric, cost: Numeric): Dec | null =>
  percent(dec(revenue).minus(dec(cost)), dec(revenue));

/** Рентабельність продажів: чистий операційний прибуток на 100 одиниць виручки. */
export const profitability = (netProfit: Numeric, revenue: Numeric): Dec | null =>
  percent(dec(netProfit), dec(revenue));

/** Зміна до попереднього періоду у відсотках. null, коли порівнювати нема з чим. */
export function change(current: Numeric, previous: Numeric): Dec | null {
  const before = dec(previous);
  return before.isZero() ? null : dec(current).minus(before).div(before.abs()).times(100).toDecimalPlaces(1);
}

export interface ProfitInput {
  salesTotal: Numeric;
  refundsTotal: Numeric;
  salesCost: Numeric;
  returnedCost: Numeric;
  operatingExpenses: Numeric;
  /** Списання, недостачі та уточнення собівартості. Від'ємне значення означає надлишок. */
  stockLosses: Numeric;
}

export interface ProfitResult {
  revenue: Dec;
  costOfGoods: Dec;
  grossProfit: Dec;
  expenses: Dec;
  netProfit: Dec;
}

/**
 * Звіт про прибуток. Закупівля товару сюди не входить: гроші за неї показує рух коштів,
 * а у прибутку враховано собівартість лише проданого.
 */
export function profit(input: ProfitInput): ProfitResult {
  const revenue = dec(input.salesTotal).minus(dec(input.refundsTotal));
  const costOfGoods = dec(input.salesCost).minus(dec(input.returnedCost));
  const grossProfit = revenue.minus(costOfGoods);
  const expenses = dec(input.operatingExpenses).plus(dec(input.stockLosses));
  return { revenue, costOfGoods, grossProfit, expenses, netProfit: grossProfit.minus(expenses) };
}
