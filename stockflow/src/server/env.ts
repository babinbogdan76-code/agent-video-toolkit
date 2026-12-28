import "server-only";
import { z } from "zod";

const optional = z
  .string()
  .trim()
  .optional()
  .transform((value) => value || undefined);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "не вказано рядок підключення до PostgreSQL"),
  /** Логін власника бази. Потрібен, лише якщо застосунок працює під обмеженим (docs/SECURITY.md). */
  MIGRATION_DATABASE_URL: optional,
  DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(10),
  BETTER_AUTH_SECRET: z.string().min(32, "потрібно щонайменше 32 символи"),
  APP_URL: optional,
  RAILWAY_PUBLIC_DOMAIN: optional,
  PORT: optional,
  REGISTRATION_MODE: z.enum(["first-user", "open", "closed"]).default("first-user"),
  S3_ENDPOINT: optional,
  S3_BUCKET: optional,
  S3_REGION: optional,
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false", ""])
    .optional()
    .transform((value) => value === "true"),
  RESEND_API_KEY: optional,
  EMAIL_FROM: optional,
  RAILWAY_GIT_COMMIT_SHA: optional,
});

export type Env = Omit<z.infer<typeof schema>, "APP_URL"> & { APP_URL: string };

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // Лише назви змінних і причини: значення секретів у журнал не потрапляють.
    const problems = parsed.error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`).join("\n");
    throw new Error(`Неправильні змінні середовища:\n${problems}`);
  }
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

export const isStorageConfigured = (): boolean => {
  const e = env();
  return Boolean(e.S3_ENDPOINT && e.S3_BUCKET && e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY);
};

export const isEmailConfigured = (): boolean => Boolean(env().RESEND_API_KEY && env().EMAIL_FROM);
