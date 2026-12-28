import { Dec, type Numeric, dec, sum } from "@/lib/decimal";

/**
 * Ділить суму пропорційно вагам так, щоб частини точно дорівнювали цілому (метод найбільшого залишку).
 * Копійки, що лишилися після округлення вниз, отримують рядки з найбільшою відкинутою частиною.
 */
export function allocate(total: Numeric, weights: readonly Numeric[], digits = 2): Dec[] {
  if (weights.length === 0) return [];
  const amount = dec(total);
  const values = weights.map(dec);
  const weightTotal = sum(values);
  const share = (index: number): Dec =>
    weightTotal.isZero() ? amount.div(values.length) : amount.times(values[index]!).div(weightTotal);

  const exact = values.map((_, index) => share(index));
  const parts = exact.map((value) => value.toDecimalPlaces(digits, Dec.ROUND_DOWN));
  const step = new Dec(10).pow(-digits).times(amount.isNegative() ? -1 : 1);
  let units = amount.minus(sum(parts)).div(step).toDecimalPlaces(0).toNumber();

  const order = exact
    .map((value, index) => ({ index, remainder: value.minus(parts[index]!).abs() }))
    .sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
  for (let i = 0; units > 0; i++, units--) {
    const { index } = order[i % order.length]!;
    parts[index] = parts[index]!.plus(step);
  }
  return parts;
}
