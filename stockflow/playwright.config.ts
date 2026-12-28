import { defineConfig, devices } from "@playwright/test";
import { BASE_URL, STORAGE_PORT } from "./tests/e2e/support/server";

const ci = Boolean(process.env.CI);

/**
 * Наскрізні тести ходять по production-збірці з порожньою базою, а не по режиму розробки.
 * Основний пристрій тут телефон: саме з нього працює власник.
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: ci,
  workers: ci ? 2 : 3,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: ci ? [["github"], ["list"]] : "list",
  use: {
    baseURL: BASE_URL,
    locale: "uk-UA",
    timezoneId: "Europe/Kyiv",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 10_000,
  },
  projects: [
    { name: "phone", testIgnore: /desktop\.spec/, use: { ...devices["iPhone 15"], browserName: "chromium" } },
    { name: "desktop", testMatch: /(desktop|pages)\.spec/, use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    // Рушій Safari: E2E_SAFARI=1. Потрібен встановлений WebKit (npx playwright install webkit) або образ mcr.microsoft.com/playwright.
    // Штучна камера і Service Worker у ньому для тестів недоступні.
    ...(process.env.E2E_SAFARI ? [{ name: "safari", testIgnore: /(desktop|scanner|pwa)\.spec/, use: { ...devices["iPhone 15"], browserName: "webkit" as const } }] : []),
  ],
  webServer: [
    { command: "node tests/e2e/support/storage-server.mjs", url: `http://localhost:${STORAGE_PORT}/health`, reuseExistingServer: !ci },
    { command: "bash scripts/e2e-server.sh", url: `${BASE_URL}/api/ready`, reuseExistingServer: !ci, timeout: 90_000 },
  ],
});
