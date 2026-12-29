/**
 * Складає теку для роботи на сервері: інструмент Prisma, драйвер PostgreSQL, міграції та сценарії.
 * Версії беруться з package-lock.json, тому образ застосовує міграції тією самою версією, що й розробка.
 *
 *   node scripts/bundle-migrator.ts <тека>
 */
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

interface LockedPackage {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

const root = path.resolve(import.meta.dirname, "..");
const target = process.argv[2];
if (!target) throw new Error("Вкажіть теку призначення.");

const { packages } = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8")) as {
  packages: Record<string, LockedPackage>;
};

/** Шукає пакет так само, як Node.js: від теки того, хто його просить, угору до кореня. */
function locate(name: string, from: string): string | null {
  for (let base = from; ;) {
    const candidate = `${base ? `${base}/` : ""}node_modules/${name}`;
    if (packages[candidate]) return candidate;
    if (!base) return null;
    const parent = base.lastIndexOf("/node_modules/");
    base = parent < 0 ? "" : base.slice(0, parent);
  }
}

const needed = new Set<string>();
function collect(location: string): void {
  if (needed.has(location)) return;
  needed.add(location);
  const { dependencies, optionalDependencies } = packages[location]!;
  for (const name of Object.keys({ ...dependencies, ...optionalDependencies })) {
    const found = locate(name, location);
    if (found && existsSync(path.join(root, found))) collect(found);
    else if (dependencies?.[name])
      throw new Error(`Не знайдено пакет ${name}, потрібний для ${location}. Виконайте npm ci.`);
  }
}
for (const name of ["prisma", "pg", "aws4fetch"]) collect(`node_modules/${name}`);

for (const location of needed) {
  cpSync(path.join(root, location), path.join(target, location), {
    recursive: true,
    // Вкладені пакети копіюються окремо, лише якщо вони справді потрібні.
    filter: (source) => !path.relative(path.join(root, location), source).split(path.sep).includes("node_modules"),
  });
}
mkdirSync(path.join(target, "scripts"), { recursive: true });
const FILES = [
  "prisma",
  "prisma.config.ts",
  "scripts/lib",
  "scripts/migrate.ts",
  "scripts/reset-link.ts",
  "scripts/restore.ts",
  "src/server/backup/dump.ts",
  "src/server/backup/tools.ts",
  "src/server/db/url.ts",
  "src/server/storage/bucket.ts",
];
for (const file of FILES) cpSync(path.join(root, file), path.join(target, file), { recursive: true });
// Сценарії використовують import, тому тека має бути ES-модулем.
cpSync(path.join(root, "package.json"), path.join(target, "package.json"));
console.log(`Скопійовано пакетів: ${needed.size}`);
