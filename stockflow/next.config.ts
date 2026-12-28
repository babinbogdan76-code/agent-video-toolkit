import { readdirSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

/** Заголовки для всіх відповідей. Політику вмісту (CSP) для сторінок додає src/proxy.ts, бо їй потрібен одноразовий код. */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // Адреси запрошень і відновлення пароля містять одноразові коди, тому стороннім сайтам адреса не передається.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

/** Остання міграція, без якої ця версія не працюватиме: src/server/readiness.ts перевіряє, що її застосовано. */
const requiredMigration = readdirSync(path.join(import.meta.dirname, "prisma/migrations"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
  .at(-1);

const config: NextConfig = {
  env: { REQUIRED_MIGRATION: requiredMigration },
  output: "standalone",
  outputFileTracingRoot: import.meta.dirname,
  turbopack: { root: import.meta.dirname },
  poweredByHeader: false,
  reactStrictMode: true,
  agentRules: false,
  devIndicators: false,
  // Відкритий застосунок помічає нову версію і перезавантажує сторінку, а не змішує стару з новою.
  deploymentId: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 12) || undefined,
  // Фото віддає захищений маршрут /api/photos, а зменшені копії створюються під час завантаження.
  images: { unoptimized: true },
  experimental: { authInterrupts: true, agentUpgrade: false },
  headers: async () => [
    { source: "/:path*", headers: securityHeaders },
    {
      source: "/api/:path*",
      headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" }],
    },
    { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
  ],
};

export default config;
