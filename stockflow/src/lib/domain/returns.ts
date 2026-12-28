import { type Dec, type Numeric, dec, roundCost, roundMoney } from "@/lib/decimal";
import { DomainError } from "@/lib/domain/error";

export interface SoldLine {
  quantity: Numeric;
  total: Numeric;
  costTotal: Numeric;
  returnedQuantity: Numeric;
}

export const returnableQuantity = (line: SoldLine): Dec => dec(line.quantity).minus(dec(line.returnedQuantity));

/**
 * Сума і собівартість повернення частини рядка чека.
 *
 * Рахується як різниця накопичених часток, тому скільки б повернень не було, разом вони дадуть рівно ту суму
 * й ту собівартість, з якою товар продали, без втраченої чи зайвої копійки.
 */
export function returnAmounts(line: SoldLine, quantity: Numeric): { total: Dec; cost: Dec } {
  const sold = dec(line.quantity);
  const before = dec(line.returnedQuantity);
  const after = before.plus(dec(quantity));
  if (dec(quantity).lessThanOrEqualTo(0)) throw new DomainError("Вкажіть кількість для повернення.");
  if (after.greaterThan(sold)) throw new DomainError("Не можна повернути більше товару, ніж було продано.");
  const share = (value: Numeric, part: Dec, round: (v: Numeric) => Dec): Dec =>
    part.equals(sold) ? dec(value) : round(dec(value).times(part).div(sold));
  return {
    total: share(line.total, after, roundMoney).minus(share(line.total, before, roundMoney)),
    cost: share(line.costTotal, after, roundCost).minus(share(line.costTotal, before, roundCost)),
  };
}

/** Розрахунок обміну: скільки зараховано, скільки доплачує покупець і скільки повертаємо йому ми. */
export function settleExchange(returnTotal: Numeric, newTotal: Numeric): { credited: Dec; toPay: Dec; toRefund: Dec } {
  const returned = dec(returnTotal);
  const next = dec(newTotal);
  const credited = returned.lessThan(next) ? returned : next;
  return { credited, toPay: next.minus(credited), toRefund: returned.minus(credited) };
}
