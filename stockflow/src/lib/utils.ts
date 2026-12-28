import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const merge = extendTailwindMerge({ extend: { classGroups: { "font-size": ["text-2xs", "text-figure"] } } });

/** Об'єднує класи: пізніший клас Tailwind замінює попередній тієї самої властивості. */
export const cn = (...inputs: ClassValue[]): string => merge(clsx(inputs));
