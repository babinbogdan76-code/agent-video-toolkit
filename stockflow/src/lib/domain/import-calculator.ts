import { type Dec, type Numeric, dec, roundMoney, sum } from "@/lib/decimal";
import { type Currency, type RateTable, convert, rateOf } from "@/lib/domain/currency";
import { DomainError } from "@/lib/domain/error";
import { margin, markup } from "@/lib/domain/finance";

export interface ImportCalculatorInput {
  unitPrice: Numeric;
  priceCurrency: Currency;
  quantity: Numeric;
  /** Вага одиниці в кілограмах. */
  unitWeight: Numeric;
  deliveryPerKg: Numeric;
  deliveryCurrency: Currency;
  /** Пакування на одиницю товару. */
  packagingPerUnit: Numeric;
  packagingCurrency: Currency;
  /** Комісія посередника у відсотках від вартості товару. */
  commissionPercent: Numeric;
  /** Фіксована комісія за все замовлення: банк, викуп, оформлення. */
  commissionFixed: Numeric;
  commissionCurrency: Currency;
  rates: RateTable;
  salePrice?: Numeric | null;
}

export interface ImportCalculatorResult {
  totalWeight: Dec;
  /** Скільки доларів коштує один юань за вказаними курсами. */
  cnyToUsd: Dec | null;
  goods: Dec;
  delivery: Dec;
  packaging: Dec;
  commission: Dec;
  total: Dec;
  totalUsd: Dec | null;
  unitCost: Dec;
  unitCostUsd: Dec | null;
  profitPerUnit: Dec | null;
  markup: Dec | null;
  margin: Dec | null;
}

/** Повна собівартість одиниці імпортного товару. Усі підсумки в базовій валюті (UAH). */
export function calculateImport(input: ImportCalculatorInput): ImportCalculatorResult {
  const quantity = dec(input.quantity);
  if (quantity.lessThanOrEqualTo(0)) throw new DomainError("Вкажіть кількість більшу за нуль.", "quantity");
  const { rates } = input;
  const base = (amount: Dec, currency: Currency): Dec =>
    amount.isZero() ? amount : roundMoney(amount.times(rateOf(rates, currency)));

  const goodsOriginal = dec(input.unitPrice).times(quantity);
  const totalWeight = dec(input.unitWeight).times(quantity);
  const goods = base(goodsOriginal, input.priceCurrency);
  const delivery = base(totalWeight.times(dec(input.deliveryPerKg)), input.deliveryCurrency);
  const packaging = base(dec(input.packagingPerUnit).times(quantity), input.packagingCurrency);
  const commission = roundMoney(goods.times(dec(input.commissionPercent)).div(100)).plus(
    base(dec(input.commissionFixed), input.commissionCurrency),
  );
  const total = sum([goods, delivery, packaging, commission]);
  const unitCost = roundMoney(total.div(quantity));
  const hasUsd = dec(rates.USD).greaterThan(0);
  const salePrice = input.salePrice === null || input.salePrice === undefined ? null : dec(input.salePrice);
  const exactUnitCost = total.div(quantity);

  return {
    totalWeight: totalWeight.toDecimalPlaces(3),
    cnyToUsd: hasUsd && dec(rates.CNY).greaterThan(0) ? convert(1, "CNY", "USD", rates).toDecimalPlaces(4) : null,
    goods,
    delivery,
    packaging,
    commission,
    total,
    totalUsd: hasUsd ? roundMoney(total.div(rateOf(rates, "USD"))) : null,
    unitCost,
    unitCostUsd: hasUsd ? roundMoney(exactUnitCost.div(rateOf(rates, "USD"))) : null,
    profitPerUnit: salePrice ? roundMoney(salePrice.minus(exactUnitCost)) : null,
    markup: salePrice ? markup(salePrice, exactUnitCost) : null,
    margin: salePrice ? margin(salePrice, exactUnitCost) : null,
  };
}
