/**
 * Нормалізація пошукового запиту. Має давати той самий результат, що й функція бази sf_normalize()
 * (prisma/migrations/20261228090100_integrity). Рівність перевіряє tests/integration/catalog.test.ts.
 *
 * Літери записані кодами: кирилична «е» і латинська «e» на екрані не відрізняються.
 */
const REPLACEMENTS: Record<string, string> = {
  "\u0491": "\u0433", // ґ до г
  "\u0454": "e", // є до e
  "\u0457": "i", // ї до i
  "\u0439": "\u0438", // й до и
  "\u0451": "e",
  "\u044b": "\u0438",
  "\u044d": "e",
  // кириличні літери, однакові на вигляд з латинськими
  "\u0430": "a",
  "\u0432": "b",
  "\u0435": "e",
  "\u043a": "k",
  "\u043c": "m",
  "\u043d": "h",
  "\u043e": "o",
  "\u0440": "p",
  "\u0441": "c",
  "\u0442": "t",
  "\u0443": "y",
  "\u0445": "x",
  "\u0456": "i",
};
const REMOVED = new Set(["\u044a", "'", "\u2019", "\u02bc", "`", "\u00b4", '"', "\u00ab", "\u00bb"]);

export function normalizeSearch(input: string): string {
  let out = "";
  for (const char of input.toLowerCase()) {
    if (REMOVED.has(char)) continue;
    out += REPLACEMENTS[char] ?? char;
  }
  return out.replace(/\s+/g, " ").trim();
}

/** Слова запиту: товар має містити кожне з них, порядок не важливий. */
export function searchTokens(input: string, limit = 6): string[] {
  const normalized = normalizeSearch(input);
  return normalized === "" ? [] : [...new Set(normalized.split(" "))].slice(0, limit);
}

/** Шаблон LIKE, у якому введені користувачем %, _ та \ є звичайними символами. */
export const likePattern = (token: string): string => `%${token.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
