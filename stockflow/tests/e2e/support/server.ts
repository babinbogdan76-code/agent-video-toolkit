/** Адреси, на яких працюють застосунок і сховище під час наскрізних тестів. Ті самі, що у scripts/e2e-server.sh. */
export const PORT = Number(process.env.E2E_PORT ?? 3100);
export const STORAGE_PORT = Number(process.env.E2E_STORAGE_PORT ?? 3190);
export const BASE_URL = `http://localhost:${PORT}`;
export const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/stockflow_e2e";
