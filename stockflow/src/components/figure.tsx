import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/** Довжина числа для класів `fit-*`: за нею вони рахують розмір шрифту. */
export const figureLength = (text: string): CSSProperties => ({ "--chars": text.length }) as CSSProperties;

/**
 * Велике число одним рядком: довга сума зменшує шрифт під ширину картки (`@container`), а не рветься посередині.
 * Найбільший розмір задає клас `fit-*`.
 */
export const Figure = ({ className, children }: { className: string; children: string }) => (
  <span className={cn("font-display tabular-nums", className)} style={figureLength(children)}>
    {children}
  </span>
);
