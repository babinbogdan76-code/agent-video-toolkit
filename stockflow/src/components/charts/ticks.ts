/**
 * Круглі поділки осі від нуля: крок завжди 1, 2, 2,5 або 5 на степінь десяти.
 * Для кількості чеків дробових поділок не буває.
 */
export function niceTicks(min: number, max: number, { target = 4, integer = false } = {}): number[] {
  const low = Math.min(0, min);
  const high = Math.max(0, max);
  const rough = (high - low || 1) / target;
  const power = 10 ** Math.floor(Math.log10(rough));
  const steps = integer && power < 10 ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  const candidate = steps.map((step) => step * power).find((step) => step >= rough * 0.999) ?? power * 10;
  const step = integer ? Math.max(1, Math.round(candidate)) : candidate;
  const ticks: number[] = [];
  for (let index = Math.floor(low / step); index <= Math.max(1, Math.ceil(high / step - 1e-9)); index += 1)
    ticks.push(Number((index * step).toPrecision(12)) || 0);
  return ticks;
}

/** Ширина осі за найдовшим підписом розміром 12 px: цифри та літери майже однакові, пробіли й крапки вдвічі вужчі. */
export const axisWidth = (labels: readonly string[]): number =>
  10 + Math.max(0, ...labels.map((label) => 7 * label.length - 3.5 * (label.match(/[\s.,]/g)?.length ?? 0)));
