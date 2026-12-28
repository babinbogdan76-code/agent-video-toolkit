import { afterAll } from "vitest";
import { TEST_DATABASE_URL } from "./database";

Object.assign(process.env, {
  DATABASE_URL: TEST_DATABASE_URL,
  DATABASE_POOL_SIZE: "8",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-1234",
  APP_URL: "http://localhost:3000",
  REGISTRATION_MODE: "open",
});

afterAll(async () => {
  const { db } = await import("@/server/db/client");
  await db().$disconnect();
});
