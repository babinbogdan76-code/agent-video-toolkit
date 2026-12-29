import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "@/server/env";

const SECRET = "0123456789abcdef0123456789abcdef";
const STORAGE = {
  S3_ENDPOINT: "https://storage.example.com",
  S3_BUCKET: "photos",
  S3_ACCESS_KEY_ID: "ключ",
  S3_SECRET_ACCESS_KEY: "секрет-сховища",
};
const NAMES = [
  ...["DATABASE_URL", "MIGRATION_DATABASE_URL", "DATABASE_POOL_SIZE", "BETTER_AUTH_SECRET", "APP_URL", "PORT"],
  ...["RAILWAY_PUBLIC_DOMAIN", "REGISTRATION_MODE", "S3_REGION", "S3_FORCE_PATH_STYLE", "RESEND_API_KEY", "EMAIL_FROM"],
  ...Object.keys(STORAGE),
];

/** Читає змінні так, як під час запуску: кожен виклик у «новому процесі». */
async function start(variables: Record<string, string>): Promise<Env> {
  vi.resetModules();
  for (const [name, value] of Object.entries({
    DATABASE_URL: "postgresql://postgres:таємний@db:5432/railway",
    BETTER_AUTH_SECRET: SECRET,
    RAILWAY_PUBLIC_DOMAIN: "stockflow.up.railway.app",
    ...variables,
  }))
    vi.stubEnv(name, value);
  return (await import("@/server/env")).env();
}

describe("змінні середовища", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    for (const name of NAMES) vi.stubEnv(name, undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("вистачає бази й секрету, а порожня змінна означає те саме, що й відсутня", async () => {
    const minimal = await start({});
    expect(minimal).toMatchObject({
      APP_URL: "https://stockflow.up.railway.app",
      REGISTRATION_MODE: "first-user",
      DATABASE_POOL_SIZE: 10,
      S3_FORCE_PATH_STYLE: false,
    });
    const empty = Object.fromEntries(
      NAMES.filter((name) => !["DATABASE_URL", "BETTER_AUTH_SECRET", "RAILWAY_PUBLIC_DOMAIN"].includes(name)).map(
        (name) => [name, " "],
      ),
    );
    expect(await start(empty)).toEqual(minimal);
  });

  it.each<[string, Record<string, string>, string]>([
    ["посилання на базу не спрацювало", { DATABASE_URL: "" }, "DATABASE_URL: потрібна адреса PostgreSQL"],
    ["посилання лишилося текстом", { DATABASE_URL: "${{Postgres.DATABASE_URL}}" }, "DATABASE_URL: потрібна адреса"],
    ["секрет закороткий", { BETTER_AUTH_SECRET: "закороткий" }, "BETTER_AUTH_SECRET: потрібно щонайменше 32"],
    ["домен без https", { APP_URL: "oblik.example.com" }, "APP_URL: потрібна повна адреса сайту разом із https"],
    [
      "домен через http",
      { APP_URL: "http://oblik.example.com" },
      "APP_URL: потрібна повна адреса сайту разом із https",
    ],
    ["адреса без схеми", { APP_URL: "localhost:3000" }, "APP_URL: потрібна повна адреса сайту"],
    ["вигаданий режим", { REGISTRATION_MODE: "first" }, "REGISTRATION_MODE: можна вказати first-user"],
    ["забагато з'єднань", { DATABASE_POOL_SIZE: "500" }, "DATABASE_POOL_SIZE: потрібне ціле число від 1 до 50"],
    ["сховище без ключа", { ...STORAGE, S3_SECRET_ACCESS_KEY: "" }, "S3_SECRET_ACCESS_KEY: порожня"],
    ["сховище без адреси", { ...STORAGE, S3_ENDPOINT: "storage.example.com" }, "S3_ENDPOINT: потрібна повна адреса"],
    ["листи без відправника", { RESEND_API_KEY: "re_таємний" }, "EMAIL_FROM: порожня"],
    ["домен створено після розгортання", { RAILWAY_PUBLIC_DOMAIN: "" }, "APP_URL: невідома адреса сайту"],
  ])("%s: запуск зупиняється, причина названа", async (_, variables, reason) => {
    const error: Error = await start(variables).then(
      () => expect.unreachable(),
      (error: Error) => error,
    );
    expect(error.message).toContain("Неправильні змінні середовища");
    expect(error.message).toContain(reason);
    expect(error.message, "значення секретів у журнал не потрапляють").not.toMatch(/таємний|секрет-сховища|закороткий/);
  });

  it("усі помилки названо відразу, щоб не розгортати по разу на кожну", async () => {
    const wrong = { DATABASE_URL: "", BETTER_AUTH_SECRET: "", RAILWAY_PUBLIC_DOMAIN: "", S3_BUCKET: "photos" };
    const { message } = await start(wrong).then(
      () => expect.unreachable(),
      (error: Error) => error,
    );
    expect(message.match(/^ {2}\w+(?=: )/gm)!.map((name) => name.trim())).toEqual([
      ...["DATABASE_URL", "BETTER_AUTH_SECRET", "S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "APP_URL"],
    ]);
  });

  it("свій комп'ютер працює без https, листи без ключа просто вимкнено", async () => {
    const local = await start({ APP_URL: "http://localhost:3000/", EMAIL_FROM: "StockFlow <a@example.com>" });
    expect(local.APP_URL).toBe("http://localhost:3000");
    expect((await import("@/server/env")).isEmailConfigured()).toBe(false);
    expect(await start({ ...STORAGE, S3_ENDPOINT: "http://garage.railway.internal:3900" })).toMatchObject({
      S3_BUCKET: "photos",
    });
  });
});
