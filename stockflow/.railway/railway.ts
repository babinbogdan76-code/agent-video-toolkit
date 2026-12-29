/**
 * Інфраструктура StockFlow на Railway: вебсервіс, PostgreSQL і приватне сховище для фото та резервних копій.
 *
 *   railway config plan    показує, що зміниться, і нічого не робить
 *   railway config apply   застосовує зміни після вашого підтвердження
 *
 * Обидві команди запускаються з цієї теки (stockflow). Ті самі налаштування можна зробити вручну в панелі Railway:
 * RAILWAY_DEPLOYMENT.md, розділ «Налаштування сервісу».
 */
import { bucket, defineRailway, github, postgres, preserve, project, ref, service } from "railway/iac";

/** Репозиторій і тека. Після перенесення в окремий репозиторій тека стане порожньою: див. RAILWAY_DEPLOYMENT.md. */
const REPOSITORY = process.env.STOCKFLOW_REPOSITORY ?? "babinbogdan76-code/agent-video-toolkit";
const DIRECTORY = process.env.STOCKFLOW_DIRECTORY ?? "stockflow";
/**
 * Застосунок і база мають стояти поруч: одна сторінка звертається до бази близько десяти разів поспіль, тож відстань
 * між ними додається до кожної. Амстердам є найближчим до України регіоном Railway.
 */
const REGION = "europe-west4-drams3a";
const BUCKET_REGION = "ams";
/** Копії тому PostgreSQL Railway робить лише на тарифі Pro. Копії у сховищі StockFlow щодня створює сам на будь-якому. */
const VOLUME_BACKUPS = process.env.STOCKFLOW_VOLUME_BACKUPS === "true";
/** Застосунок працює під обліковим записом із мінімальними правами: docs/SECURITY.md, розділ «Мінімальні права в базі». */
const LIMITED_LOGIN = process.env.STOCKFLOW_LIMITED_LOGIN === "true";

export default defineRailway((ctx) => {
  const production = ctx.isEnvironment("production");
  const database = postgres("Postgres", {
    region: REGION,
    ...(VOLUME_BACKUPS && production && { volume: { backupSchedules: ["DAILY", "WEEKLY", "MONTHLY"] } }),
  });
  const photos = bucket("photos", { region: BUCKET_REGION });

  const web = service("StockFlow Web", {
    source: github(REPOSITORY, {
      branch: ctx.isEnvironment("staging") ? "staging" : "main",
      rootDirectory: DIRECTORY ? `/${DIRECTORY}` : undefined,
      // Wait for CI: версія з помилкою в тестах не розгортається.
      checkSuites: true,
    }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "Dockerfile",
      watchPatterns: [`${DIRECTORY ? `/${DIRECTORY}` : ""}/**`],
    },
    regions: { [REGION]: 1 },
    deploy: {
      preDeployCommand: ["node migrate/scripts/migrate.ts"],
      preDeployTimeoutSeconds: 600,
      // Під час розгортання чекає на базу та міграції, далі показує лише, що застосунок живий (src/server/readiness.ts).
      healthcheckPath: "/api/health",
      healthcheckTimeout: 120,
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
      // Попередня версія ще пів хвилини відповідає, поки нова приймає користувачів, і встигає завершити розпочаті запити.
      overlapSeconds: 30,
      drainingSeconds: 30,
      // Контроль витрат: межа ресурсів для застосунку, а тестові середовища засинають, коли ними не користуються.
      limitOverride: { containers: { cpu: 1, memoryBytes: 1024 ** 3 } },
      sleepApplication: !production,
    },
    env: {
      // Заданий явно, бо той самий порт потрібен застосунку, перевірці готовності й домену.
      PORT: "3000",
      // Приватна адреса бази: з інтернету вона недоступна. Адресу з обмеженим логіном власник задає сам, бо в ній пароль.
      DATABASE_URL: LIMITED_LOGIN ? preserve() : database.env.DATABASE_URL,
      ...(LIMITED_LOGIN && { MIGRATION_DATABASE_URL: database.env.DATABASE_URL }),
      // Секрет власник задає сам (openssl rand -hex 32), файл його лише не чіпає. ctx.randomString для секретів не годиться:
      // це хеш від назви середовища, який може порахувати будь-хто.
      BETTER_AUTH_SECRET: preserve(),
      S3_ENDPOINT: ref(photos, "ENDPOINT"),
      S3_BUCKET: ref(photos, "BUCKET"),
      S3_REGION: ref(photos, "REGION"),
      S3_ACCESS_KEY_ID: ref(photos, "ACCESS_KEY_ID"),
      S3_SECRET_ACCESS_KEY: ref(photos, "SECRET_ACCESS_KEY"),
    },
  });

  return project("StockFlow", {
    resources: [database, photos, web],
    // Необов'язкові змінні власник додає в панелі. Без цього списку команда apply видалила б їх.
    variables: {
      ignore: [
        "APP_URL",
        "REGISTRATION_MODE",
        "RESEND_API_KEY",
        "EMAIL_FROM",
        "DATABASE_POOL_SIZE",
        "MIGRATION_DATABASE_URL",
        "RESTORE_DATABASE_URL",
        "ALLOW_DESTRUCTIVE_MIGRATIONS",
        "S3_FORCE_PATH_STYLE",
      ],
    },
  });
});
