import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

if (existsSync(".env")) process.loadEnvFile(".env");

/**
 * Міграції виконуються під обліковим записом власника бази.
 * MIGRATION_DATABASE_URL потрібна лише тоді, коли застосунок працює під окремим обмеженим логіном
 * (див. docs/SECURITY.md, розділ про мінімальні права). В інших випадках достатньо DATABASE_URL.
 */
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: process.env.MIGRATIONS_DIR || "prisma/migrations" },
  datasource: {
    url: process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL || "",
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL || undefined,
  },
});
