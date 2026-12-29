import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const merge = extendTailwindMerge({
  extend: { classGroups: { "font-size": ["text-2xs", { fit: ["sm", "base", "lg", "xl", "2xl", "3xl", "figure"] }] } },
});

/**
 * Назву без пробілів на кілька десятків символів (так часто пишуть у вивантаженнях: «Кабель_USB_2м_чорний») дозволено
 * переносити будь-де. Інакше вона розсунула б таблицю за край екрана. Звичайні слова лишаються цілими.
 */
export const wrapLong = (text: string): string => (/[^\s-]{25,}/.test(text) ? "wrap-anywhere" : "");

/** Об'єднує класи: пізніший клас Tailwind замінює попередній тієї самої властивості. */
export const cn = (...inputs: ClassValue[]): string => merge(clsx(inputs));
