/** Окрема база для інтеграційних тестів. Адресу можна змінити через TEST_DATABASE_URL. */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/stockflow_test";
