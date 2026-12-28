import { type Dec, type Numeric, dec, roundCost, roundMoney, roundUnitCost, sum } from "@/lib/decimal";
import { allocate } from "@/lib/domain/allocate";
import { DomainError } from "@/lib/domain/error";

export type AllocationMethod = "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT";

export interface PurchaseLineInput {
  quantity: Numeric;
  /** Ціна одиниці у валюті закупівлі. */
  unitPrice: Numeric;
  weightKg?: Numeric | null;
}

export interface PurchaseCostInput {
  amount: Numeric;
  /** Курс валюти цієї витрати до базової. */
  exchangeRate: Numeric;
}

export interface PurchaseTotals {
  lines: { lineTotal: Dec; allocatedCost: Dec; landedTotal: Dec; landedUnitCost: Dec }[];
  costs: { amountBase: Dec }[];
  /** Товари у валюті закупівлі. */
  subtotal: Dec;
  /** Додаткові витрати у валюті закупівлі. */
  extraTotal: Dec;
  total: Dec;
  extraBase: Dec;
  totalBase: Dec;
}

/**
 * Повна собівартість закупівлі: ціна товарів за курсом плюс розподілені доставка, пакування та комісії.
 * Сума собівартостей рядків завжди дорівнює повній вартості закупівлі в базовій валюті.
 */
export function calculatePurchase(
  lines: readonly PurchaseLineInput[],
  costs: readonly PurchaseCostInput[],
  options: { exchangeRate: Numeric; allocation: AllocationMethod },
): PurchaseTotals {
  const rate = dec(options.exchangeRate);
  if (rate.lessThanOrEqualTo(0)) throw new DomainError("Курс валюти має бути більшим за нуль.", "exchangeRate");

  const lineTotals = lines.map((line) => roundMoney(dec(line.quantity).times(dec(line.unitPrice))));
  const lineBases = lineTotals.map((total) => roundCost(total.times(rate)));
  const costBases = costs.map((cost) => roundMoney(dec(cost.amount).times(dec(cost.exchangeRate))));
  const extraBase = sum(costBases);

  const allocated = allocate(extraBase, allocationWeights(lines, lineBases, options.allocation, extraBase), 4);
  const landed = lineBases.map((base, index) => base.plus(allocated[index]!));
  const subtotal = sum(lineTotals);
  const extraTotal = roundMoney(extraBase.div(rate));

  return {
    lines: lines.map((line, index) => ({
      lineTotal: lineTotals[index]!,
      allocatedCost: allocated[index]!,
      landedTotal: landed[index]!,
      landedUnitCost: roundUnitCost(landed[index]!.div(dec(line.quantity))),
    })),
    costs: costBases.map((amountBase) => ({ amountBase })),
    subtotal,
    extraTotal,
    total: subtotal.plus(extraTotal),
    extraBase,
    totalBase: roundMoney(sum(landed)),
  };
}

function allocationWeights(
  lines: readonly PurchaseLineInput[],
  lineBases: readonly Dec[],
  method: AllocationMethod,
  extraBase: Dec,
): Dec[] {
  if (method === "BY_QUANTITY") return lines.map((line) => dec(line.quantity));
  if (method === "BY_WEIGHT") {
    const weights = lines.map((line) => dec(line.weightKg).times(dec(line.quantity)));
    if (!extraBase.isZero() && weights.some((weight) => weight.lessThanOrEqualTo(0))) {
      throw new DomainError(
        "Щоб розподілити витрати за вагою, вкажіть вагу одиниці для кожного товару.",
        "allocationMethod",
      );
    }
    return weights;
  }
  // Усі ціни нульові (наприклад, безкоштовні зразки): ділимо доставку за кількістю.
  return sum(lineBases).isZero() ? lines.map((line) => dec(line.quantity)) : [...lineBases];
}

export interface ReceivableLine {
  quantity: Numeric;
  receivedQuantity: Numeric;
  landedTotal: Numeric;
}

/** Собівартість чергового часткового отримання. Після останньої частини сума дорівнює собівартості рядка. */
export function receiptCost(line: ReceivableLine, quantity: Numeric): Dec {
  const ordered = dec(line.quantity);
  const before = dec(line.receivedQuantity);
  const after = before.plus(dec(quantity));
  if (dec(quantity).lessThanOrEqualTo(0)) throw new DomainError("Вкажіть отриману кількість.");
  if (after.greaterThan(ordered)) throw new DomainError("Отримано більше товару, ніж замовлено.");
  const upTo = (part: Dec): Dec =>
    part.equals(ordered) ? dec(line.landedTotal) : roundCost(dec(line.landedTotal).times(part).div(ordered));
  return upTo(after).minus(upTo(before));
}
