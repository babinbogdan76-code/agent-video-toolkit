import localFont from "next/font/local";

/**
 * Fixel, відкритий український шрифт MacPaw (ліцензія OFL, src/app/fonts/OFL.txt). Один змінний файл із латиницею
 * та кирилицею: звичайна ширина для тексту, вужча для заголовків і великих сум (клас font-display).
 * У файлі змінено табличні цифри 0 і 7: в оригіналі вони перекреслені, і дрібний нуль плутався з вісімкою.
 */
export const fixel = localFont({
  src: "./fonts/Fixel.woff2",
  variable: "--font-fixel",
  weight: "400 700",
  display: "swap",
  adjustFontFallback: "Arial",
  declarations: [{ prop: "font-stretch", value: "87.5% 100%" }],
  fallback: ["-apple-system", "BlinkMacSystemFont", "Segoe UI", "Roboto", "Arial", "sans-serif"],
});
