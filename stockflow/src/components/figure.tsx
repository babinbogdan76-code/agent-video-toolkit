import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * Ширина числа в кеглях. Цифра чи знак валюти займає 0,59–0,63 кегля, а там, де браузер округлює знаки до цілих
 * пікселів, до 0,68; пробіл, кома чи крапка до 0,3.
 */
const ems = (text: string): number => {
  const narrow = text.match(/[\s.,]/g)?.length ?? 0;
  return 0.68 * (text.length - narrow) + 0.3 * narrow;
};

/** Для класів `fit-*`, які рахують за цим розмір шрифту. Кілька чисел поруч беруть один розмір за найдовшим. */
export const figureWidth = (...texts: string[]): CSSProperties =>
  ({ "--ems": Math.max(1, ...texts.map(ems)).toFixed(2) }) as CSSProperties;

/**
 * Велике число одним рядком: довга сума зменшує шрифт під ширину картки (`@container`), а не рветься посередині.
 * Найбільший розмір задає клас `fit-*`.
 */
export const Figure = ({ className, children }: { className: string; children: string }) => (
  <span className={cn("font-display tabular-nums", className)} style={figureWidth(children)}>
    {children}
  </span>
);
