import { Dec, type Numeric, dec, roundMoney, sum } from "@/lib/decimal";
import { allocate } from "@/lib/domain/allocate";
import { type Currency, type RateTable, rateOf } from "@/lib/domain/currency";
import { DomainError } from "@/lib/domain/error";

export interface Discount {
  type: "PERCENT" | "AMOUNT";
  value: Numeric;
}

export interface CartLine {
  quantity: Numeric;
  unitPrice: Numeric;
  discount?: Discount | null;
}

export interface PricedLine {
  gross: Dec;
  itemDiscount: Dec;
  /** Частка знижки на весь чек. */
  cartDiscount: Dec;
  total: Dec;
}

export interface PricedCart {
  lines: PricedLine[];
  subtotal: Dec;
  itemDiscount: Dec;
  cartDiscount: Dec;
  total: Dec;
}

export function discountAmount(discount: Discount | null | undefined, base: Dec): Dec {
  if (!discount) return new Dec(0);
  const value = dec(discount.value);
  if (value.isNegative()) throw new DomainError("Знижка не може бути від'ємною.", "discount");
  if (discount.type === "PERCENT") {
    if (value.greaterThan(100)) throw new DomainError("Знижка не може перевищувати 100 %.", "discount");
    return roundMoney(base.times(value).div(100));
  }
  if (value.greaterThan(base)) throw new DomainError("Знижка більша за суму, на яку вона надається.", "discount");
  return roundMoney(value);
}

/**
 * Сума чека. Один і той самий розрахунок бачить касир на екрані й виконує сервер під час проведення.
 * Знижка на весь чек розподіляється між рядками, щоб прибуток кожного товару та повернення рахувалися точно.
 */
export function calculateCart(lines: readonly CartLine[], cartDiscount?: Discount | null): PricedCart {
  const priced = lines.map((line) => {
    const gross = roundMoney(dec(line.quantity).times(dec(line.unitPrice)));
    const itemDiscount = discountAmount(line.discount, gross);
    return { gross, itemDiscount, net: gross.minus(itemDiscount) };
  });
  const net = sum(priced.map((line) => line.net));
  const cartDiscountTotal = discountAmount(cartDiscount, net);
  const shares = allocate(
    cartDiscountTotal,
    priced.map((line) => line.net),
  );

  return {
    lines: priced.map((line, index) => ({
      gross: line.gross,
      itemDiscount: line.itemDiscount,
      cartDiscount: shares[index]!,
      total: line.net.minus(shares[index]!),
    })),
    subtotal: sum(priced.map((line) => line.gross)),
    itemDiscount: sum(priced.map((line) => line.itemDiscount)),
    cartDiscount: cartDiscountTotal,
    total: net.minus(cartDiscountTotal),
  };
}

/** Ціна продажу в гривні: товар із ціною у валюті продається за поточним курсом організації. */
export const salePriceBase = (price: Numeric, currency: Currency, rates: RateTable): Dec =>
  roundMoney(dec(price).times(rateOf(rates, currency)));
