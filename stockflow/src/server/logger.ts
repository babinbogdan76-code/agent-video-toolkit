import "server-only";

type Level = "info" | "warn" | "error";

/**
 * Структурований журнал: один рядок JSON на подію, Railway розбирає його автоматично.
 * Сюди передаються лише технічні поля. Тіла запитів, імена, адреси пошти, паролі та суми не записуються.
 */
function write(
  level: Level,
  message: string,
  fields: Record<string, string | number | boolean | undefined> = {},
): void {
  const line = JSON.stringify({ level, message, time: new Date().toISOString(), ...fields });
  if (level === "error") console.error(line);
  else console.warn(line);
}

/** Прибирає з тексту помилки значення, які могли потрапити туди з даних користувача. */
export function describeError(error: unknown): { error: string; stack?: string } {
  if (!(error instanceof Error)) return { error: "невідома помилка" };
  const clean = (text: string): string =>
    text
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
      .replace(/postgres(ql)?:\/\/\S+/gi, "<database-url>")
      .replace(/Failing row contains.*$/gm, "Failing row <hidden>")
      .replace(/Key \(.*?\)=\(.*?\)/g, "Key <hidden>");
  const lines = clean(error.stack ?? "").split("\n");
  return {
    error: clean(`${error.name}: ${error.message}`).slice(0, 600),
    stack:
      lines
        .filter((line) => line.trimStart().startsWith("at "))
        .slice(0, 12)
        .join("\n") || undefined,
  };
}

export const logger = {
  info: (message: string, fields?: Parameters<typeof write>[2]) => write("info", message, fields),
  warn: (message: string, fields?: Parameters<typeof write>[2]) => write("warn", message, fields),
  error: (message: string, error: unknown, fields?: Parameters<typeof write>[2]) =>
    write("error", message, { ...fields, ...describeError(error) }),
};
