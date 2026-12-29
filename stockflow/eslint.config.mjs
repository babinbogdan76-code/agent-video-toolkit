import nextPlugin from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "src/generated/**",
      "next-env.d.ts",
      "public/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "@next/next": nextPlugin, "react-hooks": reactHooks },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
      ...reactHooks.configs["recommended-latest"].rules,
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-explicit-any": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  {
    // Базовий клієнт Prisma не обмежений організацією: ним користуються лише автентифікація та інфраструктура.
    // Увесь бізнес-код ходить у базу через withTenant, де діє Row Level Security.
    files: [
      "src/app/**/*.{ts,tsx}",
      "src/features/**/*.{ts,tsx}",
      "src/components/**/*.{ts,tsx}",
      "src/server/services/**/*.ts",
      "src/server/repositories/**/*.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/server/db/client",
              message: "Використовуйте withTenant із @/server/db/tenant: прямий клієнт обходить ізоляцію організацій.",
            },
          ],
        },
      ],
    },
  },
  {
    // Цей код виконується і в браузері, а в Safari 16.4 (iPhone 8 та X) таких можливостей ще немає.
    files: ["src/components/**/*.{ts,tsx}", "src/features/**/*.{ts,tsx}", "src/hooks/**/*.ts", "src/lib/**/*.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "AbortSignal",
          property: "any",
          message: "Немає в Safari 16.4. Використовуйте withTimeout з @/lib/abort.",
        },
        ...[
          ["Object", "groupBy"],
          ["Map", "groupBy"],
          ["Promise", "withResolvers"],
          ["Promise", "try"],
          ["Array", "fromAsync"],
          ["URL", "canParse"],
        ].map(([object, property]) => ({ object, property, message: "Немає в Safari 16.4." })),
      ],
    },
  },
  {
    files: ["scripts/**/*.ts", "tests/**/*.ts", "prisma/**/*.ts"],
    rules: { "no-console": "off" },
  },
);
