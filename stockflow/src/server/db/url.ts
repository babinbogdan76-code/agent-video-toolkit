/** Чи схожий рядок на адресу PostgreSQL. Помилка в посиланні Railway дає порожній рядок або текст самого посилання. */
export const isPostgresUrl = (value: string | undefined): value is string =>
  value !== undefined && URL.canParse(value) && /^postgres(ql)?:$/.test(new URL(value).protocol);

/** Саме значення в повідомленнях не повторюється: у ньому може бути пароль. */
export const POSTGRES_URL_HINT =
  "потрібна адреса PostgreSQL. На Railway це посилання ${{Postgres.DATABASE_URL}}, де Postgres є назвою сервісу бази";

/** Причина словами драйвера. Коли в імені кілька адрес, Node.js лишає повідомлення порожнім, а причину дає лише кодом. */
export const connectionProblem = (error: unknown): string => {
  const { message, code } = error as { message?: string; code?: string };
  return message || code || String(error);
};
