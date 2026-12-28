// Next.js не копіює статичні файли у самостійну збірку: цей крок робить .next/standalone готовою до запуску.
import { cp } from "node:fs/promises";

await Promise.all([
  cp(".next/static", ".next/standalone/.next/static", { recursive: true }),
  cp("public", ".next/standalone/public", { recursive: true }),
]);
