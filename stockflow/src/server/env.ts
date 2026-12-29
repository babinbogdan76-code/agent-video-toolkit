import "server-only";
import { z } from "zod";
import { POSTGRES_URL_HINT, isPostgresUrl } from "@/server/db/url";

const optional = z.string().trim().optional();

const isWebAddress = (value: string): boolean =>
  URL.canParse(value) && ["https:", "http:"].includes(new URL(value).protocol);

/** Без https cookie сеансу не мала б захисту Secure, а телефон не дав би камери. Виняток лише для свого комп'ютера. */
const isSiteAddress = (value: string): boolean => {
  if (!isWebAddress(value)) return false;
  const { protocol, hostname } = new URL(value);
  return (
    protocol === "https:" ||
    process.env.NODE_ENV !== "production" ||
    ["localhost", "127.0.0.1", "[::1]"].includes(hostname)
  );
};

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string(POSTGRES_URL_HINT).trim().refine(isPostgresUrl, POSTGRES_URL_HINT),
  /** Логін власника бази. Потрібен, лише якщо застосунок працює під обмеженим (docs/SECURITY.md). */
  MIGRATION_DATABASE_URL: z.string().trim().refine(isPostgresUrl, POSTGRES_URL_HINT).optional(),
  DATABASE_POOL_SIZE: z
    .string()
    .trim()
    .regex(/^([1-9]|[1-4]\d|50)$/, "потрібне ціле число від 1 до 50")
    .default("10")
    .transform(Number),
  BETTER_AUTH_SECRET: z
    .string("потрібно щонайменше 32 випадкові символи: openssl rand -hex 32")
    .min(32, "потрібно щонайменше 32 випадкові символи: openssl rand -hex 32"),
  APP_URL: z
    .string()
    .trim()
    .refine(isSiteAddress, "потрібна повна адреса сайту разом із https, наприклад https://oblik.example.com")
    .optional(),
  RAILWAY_PUBLIC_DOMAIN: optional,
  PORT: optional,
  REGISTRATION_MODE: z
    .enum(["first-user", "open", "closed"], "можна вказати first-user, open або closed")
    .default("first-user"),
  S3_ENDPOINT: z
    .string()
    .trim()
    .refine(isWebAddress, "потрібна повна адреса сховища разом із https, наприклад https://storage.railway.app")
    .optional(),
  S3_BUCKET: optional,
  S3_REGION: optional,
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false"], "можна вказати true або false")
    .default("false")
    .transform((value) => value === "true"),
  RESEND_API_KEY: optional,
  EMAIL_FROM: optional,
  RAILWAY_GIT_COMMIT_SHA: optional,
});

export type Env = Omit<z.infer<typeof schema>, "APP_URL"> & { APP_URL: string };

/** Змінні, які мають сенс лише разом. Мовчки вимкнути через помилку в посиланні фото, копії бази чи листи не можна. */
function missing(given: Record<string, string | undefined>): string[] {
  const storage = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"];
  const problems = storage.some((name) => given[name])
    ? storage.filter((name) => !given[name]).map((name) => `${name}: порожня, хоча інші змінні сховища задано`)
    : [];
  if (given.RESEND_API_KEY && !given.EMAIL_FROM) problems.push("EMAIL_FROM: порожня, хоча ключ для листів задано");
  // Railway дописує домен лише під час наступного розгортання. До того посилання-запрошення вели б на localhost.
  if (given.NODE_ENV === "production" && !given.APP_URL && !given.RAILWAY_PUBLIC_DOMAIN)
    problems.push(
      "APP_URL: невідома адреса сайту. На Railway створіть домен (Settings, Networking, Generate Domain) і розгорніть ще раз, а якщо він уже є, впишіть його сюди разом із https",
    );
  return problems;
}

function load(): Env {
  // Порожня змінна означає те саме, що й відсутня: у панелі хостингу їх часто лишають без значення.
  const given = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value?.trim()));
  const parsed = schema.safeParse(given);
  // Лише назви змінних і причини: значення секретів у журнал не потрапляють. Усі відразу, щоб виправити за один раз.
  const problems = [
    ...(parsed.error?.issues ?? []).map(({ path, message }) => `${path.join(".")}: ${message}`),
    ...missing(given),
  ];
  if (!parsed.success || problems.length > 0)
    throw new Error(`Неправильні змінні середовища:\n${problems.map((problem) => `  ${problem}`).join("\n")}`);
  const value = parsed.data;
  const appUrl =
    value.APP_URL ??
    (value.RAILWAY_PUBLIC_DOMAIN ? `https://${value.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${value.PORT ?? 3000}`);
  return { ...value, APP_URL: new URL(appUrl).origin };
}

let cached: Env | undefined;

/** Перевірка відкладена до першого звернення: під час збірки образу секретів ще немає. */
export function env(): Env {
  cached ??= load();
  return cached;
}

/**
 * Перевірка під час запуску. Після помилки в instrumentation Next.js не завершується, а відповідає кодом 500, і хостинг
 * чекав би до кінця перевірки готовності. Тому процес зупиняється сам, а в журналі лишається тільки причина.
 */
export function requireEnv(): void {
  try {
    env();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

export const isStorageConfigured = (): boolean => Boolean(env().S3_ENDPOINT);

export const isEmailConfigured = (): boolean => Boolean(env().RESEND_API_KEY);
