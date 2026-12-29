/**
 * Аварійне відновлення доступу, коли листи не налаштовано, а власник забув пароль.
 * Друкує одноразове посилання для нового пароля. Запустити сценарій може лише той, хто має доступ до сервера бази.
 *
 *   npm run auth:reset-link -- адреса@example.com
 *   На Railway усередині контейнера: node migrate/scripts/reset-link.ts адреса@example.com
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { POSTGRES_URL_HINT, connectionProblem, isPostgresUrl } from "../src/server/db/url.ts";

const LINK_MINUTES = 60;

const envFile = path.resolve(import.meta.dirname, "../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

async function main(): Promise<number> {
  const email = process.argv[2]?.trim().toLowerCase();
  const { DATABASE_URL, APP_URL, RAILWAY_PUBLIC_DOMAIN, PORT } = process.env;
  if (!email) throw new Error("вкажіть email: npm run auth:reset-link -- адреса@example.com");
  if (!isPostgresUrl(DATABASE_URL)) throw new Error(`DATABASE_URL: ${POSTGRES_URL_HINT}.`);
  const origin =
    APP_URL || (RAILWAY_PUBLIC_DOMAIN ? `https://${RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${PORT ?? 3000}`);
  const client = new pg.Client({
    connectionString: DATABASE_URL,
    connectionTimeoutMillis: 10_000,
    application_name: "stockflow-reset-link",
  });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]);
    if (!rows[0]) {
      console.error("Користувача з такою адресою немає.");
      return 1;
    }
    // Той самий формат, що й у листі відновлення: у базі лише хеш, посилання діє один раз (див. verification у src/server/auth/auth.ts).
    const token = randomBytes(24).toString("base64url");
    const identifier = createHash("sha256").update(`reset-password:${token}`).digest("base64url");
    await client.query(
      `INSERT INTO verifications (id, identifier, value, expires_at, created_at, updated_at)
       VALUES ($1, $2, $3, now() + make_interval(mins => $4), now(), now())`,
      [randomUUID(), identifier, rows[0].id, LINK_MINUTES],
    );
    console.log(
      `Відкрийте це посилання протягом ${LINK_MINUTES} хвилин і створіть новий пароль. Усі відкриті сеанси завершаться.\n`,
    );
    console.log(`${new URL(origin).origin}/reset-password?token=${encodeURIComponent(token)}`);
    return 0;
  } finally {
    await client.end();
  }
}

process.exitCode = await main().catch((error: unknown) => {
  console.error(`Посилання не створено: ${connectionProblem(error)}`);
  return 1;
});
