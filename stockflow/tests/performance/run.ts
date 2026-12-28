/**
 * Вимірює швидкість на великій базі: 9 000 позицій, 80 000 чеків, 240 000 рухів (fill.sql).
 *
 *   npm run build && npm run test:performance            створює базу stockflow_perf, наповнює її та міряє
 *   npm run test:performance -- --keep                   міряє на вже наповненій базі
 *   npm run test:performance -- --keep --only=Каса       лише адреси, у назві яких є це слово
 *
 * Для кожної адреси друкується медіана та найгірший час повної відповіді сервера з кількох спроб.
 * Код завершення 1 означає, що якась медіана перевищила свою межу або облік у наповненій базі не сходиться.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";

const root = path.resolve(import.meta.dirname, "../..");
const DATABASE_URL = process.env.PERF_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/stockflow_perf";
const PORT = Number(process.env.PERF_PORT ?? 3300);
const BASE = `http://localhost:${PORT}`;
const RUNS = 5;
const PAGE_LIMIT_MS = 400;
const POS_LIMIT_MS = 150;
const PASSWORD = "вимірювання-швидкості-1";

const keep = process.argv.includes("--keep");
const only = process.argv.find((argument) => argument.startsWith("--only="))?.slice(7);
const database = new URL(DATABASE_URL).pathname.slice(1);
if (!database.endsWith("_perf")) throw new Error("Назва бази має закінчуватися на _perf, бо база буде видалена.");

const q = encodeURIComponent;
const ms = (value: number): string => `${value.toFixed(0).padStart(6)} мс`;
const median = (values: number[]): number => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;

async function sql<T extends pg.QueryResultRow>(url: string, text: string, values?: unknown[]): Promise<T[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client
    .query<T>(text, values)
    .then(({ rows }) => rows)
    .finally(() => client.end());
}

const value = async (text: string): Promise<string> => (await sql<{ value: string }>(DATABASE_URL, text))[0]!.value;

/** Один користувач зі своїм сеансом. */
class Person {
  private cookie = "";

  async call(
    method: string,
    address: string,
    body?: object | string,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; ms: number; size: number; text: string }> {
    const started = performance.now();
    const response = await fetch(BASE + address, {
      method,
      redirect: "manual",
      headers: {
        origin: BASE,
        cookie: this.cookie,
        "content-type": "application/json",
        "idempotency-key": randomUUID(),
        ...headers,
      },
      body: typeof body === "object" ? JSON.stringify(body) : body,
    });
    const text = await response.text();
    const session = response.headers.getSetCookie()[0];
    if (session) this.cookie = session.split(";")[0]!;
    if (!response.ok) throw new Error(`${method} ${address}: відповідь ${response.status} ${text.slice(0, 300)}`);
    return { status: response.status, ms: performance.now() - started, size: Buffer.byteLength(text), text };
  }

  async json<T>(...parameters: Parameters<Person["call"]>): Promise<T> {
    return JSON.parse((await this.call(...parameters)).text) as T;
  }

  static async signIn(email: string, organizationName: string): Promise<Person> {
    const person = new Person();
    const exists = (await sql(DATABASE_URL, "SELECT 1 FROM users WHERE email = $1", [email])).length > 0;
    await person.call("POST", `/api/auth/${exists ? "login" : "register"}`, {
      name: "Вимірювання",
      organizationName,
      email,
      password: PASSWORD,
    });
    return person;
  }
}

async function fill(): Promise<void> {
  const [owner] = await sql<{ tenant: string; user: string }>(
    DATABASE_URL,
    "SELECT tenant_id AS tenant, user_id AS user FROM memberships LIMIT 1",
  );
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('perf.tenant', $1, true), set_config('perf.user', $2, true)", [
      owner!.tenant,
      owner!.user,
    ]);
    await client.query(readFileSync(path.join(import.meta.dirname, "fill.sql"), "utf8"));
    await client.query("COMMIT");
    await client.query("VACUUM ANALYZE");
  } finally {
    await client.end();
  }
}

interface Probe {
  name: string;
  address: string;
  limit?: number;
  body?: () => object;
}

const periodAll = async (): Promise<string> =>
  `period=custom&from=${await value("SELECT (now() - interval '3 years')::date::text AS value")}&to=${await value("SELECT now()::date::text AS value")}`;

async function sellable(): Promise<{ id: string; price: string; barcode: string }[]> {
  return sql(
    DATABASE_URL,
    "SELECT v.id, v.sale_price::text AS price, v.barcode FROM product_variants v JOIN stock_balances b ON b.variant_id = v.id WHERE b.quantity > 30 AND v.barcode IS NOT NULL ORDER BY v.sku LIMIT 3",
  );
}

const saleBody = (items: { id: string; price: string }[]) => (): object => {
  const total = items.reduce((sum, { price }) => sum + Number(price), 0).toFixed(2);
  return {
    items: items.map(({ id }) => ({ variantId: id, quantity: "1" })),
    expectedTotal: total,
    payments: [{ method: "CASH", amount: total }],
  };
};

async function probes(): Promise<Probe[]> {
  const popular = await value(
    "SELECT p.id AS value FROM sale_items i JOIN product_variants v ON v.id = i.variant_id JOIN products p ON p.id = v.product_id GROUP BY p.id ORDER BY count(*) DESC LIMIT 1",
  );
  const items = await sellable();
  const sale = await value("SELECT id AS value FROM sales ORDER BY sold_at DESC LIMIT 1");
  const purchase = await value("SELECT id AS value FROM purchases ORDER BY order_date DESC LIMIT 1");
  const supplier = await value("SELECT id AS value FROM suppliers ORDER BY name LIMIT 1");
  const category = await value(
    "SELECT id AS value FROM categories WHERE parent_id IS NULL ORDER BY sort_order LIMIT 1",
  );
  const all = await periodAll();
  return [
    { name: "Головна, 30 днів", address: "/?period=30d" },
    { name: "Головна, три роки", address: `/?${all}`, limit: 1_500 },
    { name: "Товари", address: "/products" },
    { name: "Товари, пошук", address: `/products?q=${q("чохол шкіряний")}` },
    { name: "Товари, пошук без збігів", address: `/products?q=${q("немає такого")}` },
    { name: "Товари розділу за залишком", address: `/products?category=${category}&sort=stock` },
    { name: "Товари, сторінка 200", address: "/products?page=200" },
    { name: "Картка популярного товару", address: `/products/${popular}` },
    { name: "Продаж", address: "/sale" },
    { name: "Каса: найходовіші товари", address: "/api/catalog/search", limit: POS_LIMIT_MS },
    { name: "Каса: пошук", address: `/api/catalog/search?q=${q("кабель")}`, limit: POS_LIMIT_MS },
    { name: "Каса: пошук за артикулом", address: "/api/catalog/search?q=SF-04321", limit: POS_LIMIT_MS },
    { name: "Каса: штрихкод", address: `/api/catalog/barcode/${items[0]!.barcode}`, limit: POS_LIMIT_MS },
    { name: "Каса: проведення чека", address: "/api/sales", limit: POS_LIMIT_MS, body: saleBody(items) },
    { name: "Чеки", address: "/sales" },
    { name: "Чеки за три роки", address: `/sales?${all}` },
    { name: "Чеки, пошук за номером", address: `/sales?q=${q("4567")}` },
    { name: "Чеки, пошук за товаром", address: `/sales?q=${q("Рюкзак дитячий")}` },
    { name: "Чек", address: `/sales/${sale}` },
    { name: "Повернення", address: "/returns" },
    { name: "Повернення, пошук", address: `/returns?q=${q("кабель")}` },
    { name: "Залишки", address: "/stock" },
    { name: "Залишки, низький залишок", address: "/stock?stock=low" },
    { name: "Залишки, довго не продаються", address: "/stock?stock=slow&sort=costDesc" },
    { name: "Журнал рухів", address: "/stock/movements" },
    { name: "Журнал рухів, лише списання", address: "/stock/movements?type=WRITE_OFF" },
    { name: "Журнал рухів одного чека", address: `/stock/movements?reference=${sale}` },
    { name: "Закупівлі", address: "/purchases" },
    { name: "Закупівля", address: `/purchases/${purchase}` },
    { name: "Постачальники", address: "/suppliers" },
    { name: "Постачальник", address: `/suppliers/${supplier}` },
    { name: "Фінанси, 30 днів", address: "/finance?period=30d" },
    { name: "Фінанси, три роки", address: `/finance?${all}`, limit: 1_500 },
    { name: "Витрати", address: "/expenses" },
    { name: "Звіт за товарами, 30 днів", address: "/reports?period=30d" },
    { name: "Звіт за товарами, три роки", address: `/reports?${all}`, limit: 1_500 },
    { name: "Звіт за категоріями, три роки", address: `/reports/categories?${all}`, limit: 1_500 },
    { name: "Журнал дій", address: "/settings/audit" },
    { name: "Журнал дій, пошук", address: `/settings/audit?q=${q("Ч-45678")}` },
    { name: "Сповіщення", address: "/notifications" },
    { name: "Перевірка обліку за всім журналом", address: "/api/settings/integrity", limit: 3_000 },
    { name: "Експорт товарів, Excel", address: "/api/export/products?format=xlsx", limit: 5_000 },
    { name: "Експорт продажів за 30 днів, CSV", address: "/api/export/sales?format=csv&period=30d", limit: 5_000 },
  ];
}

function report(name: string, times: number[], limit: number, size: number): boolean {
  const slow = median(times) > limit;
  console.log(
    `${slow ? "✘" : "✓"} ${name.padEnd(36)}${ms(median(times))}   найгірше ${ms(Math.max(...times))}   межа ${ms(limit)}   ${(size / 1024).toFixed(0).padStart(5)} КБ`,
  );
  return !slow;
}

async function measure(person: Person, { name, address, limit = PAGE_LIMIT_MS, body }: Probe): Promise<boolean> {
  const times: number[] = [];
  let size = 0;
  for (let run = 0; run <= RUNS; run++) {
    const response = await person.call(body ? "POST" : "GET", address, body?.());
    // Перша відповідь прогріває сервер і до підсумку не входить.
    if (run > 0) times.push(response.ms);
    size = response.size;
  }
  return report(name, times, limit, size);
}

/** П'ять тисяч рядків: чотири тисячі нових товарів і тисяча вже наявних. Кожен крок має вкластися у свій час. */
async function measureImport(person: Person): Promise<boolean> {
  const mark = Date.now().toString(36);
  const cents = 10 + (Date.now() % 90);
  const existing = await sql<{ sku: string; name: string }>(
    DATABASE_URL,
    "SELECT v.sku, p.name FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.color IS NULL ORDER BY v.sku LIMIT 1000",
  );
  const lines = ["Назва;Артикул;Категорія;Закупівельна ціна;Ціна продажу;Кількість"];
  for (const [index, item] of existing.entries()) lines.push(`${item.name};${item.sku};;;${100 + index},${cents};`);
  for (let index = 0; index < 4_000; index++)
    lines.push(
      `Імпортований товар ${mark}-${index};IMP-${mark}-${index};Імпорт ${mark} ${index % 20};${20 + (index % 50)};${50 + (index % 90)};${1 + (index % 9)}`,
    );
  const file = lines.join("\r\n");
  const upload = await person.call("POST", "/api/import", file, {
    "content-type": "application/octet-stream",
    "x-file-name": q("товари.csv"),
  });
  const { id, mapping } = JSON.parse(upload.text) as { id: string; mapping: object };
  const preview = await person.call("POST", `/api/import/${id}/preview`, { mapping });
  const { counts } = JSON.parse(preview.text) as {
    counts: { created: number; variants: number; updated: number; errors: number };
  };
  const { created, variants, updated, errors } = counts;
  const commit = await person.call("POST", `/api/import/${id}/commit`, {
    existing: "update",
    expected: { created, variants, updated, errors },
  });
  const expected = created === 4_000 && updated === 1_000 && errors === 0;
  if (!expected) console.log(`✘ Імпорт: створено ${created}, оновлено ${updated}, помилок ${errors}`);
  return [
    report("Імпорт 5 000 рядків: читання файлу", [upload.ms], 3_000, file.length),
    report("Імпорт 5 000 рядків: перегляд", [preview.ms], 5_000, preview.size),
    report("Імпорт 5 000 рядків: запис", [commit.ms], 20_000, commit.size),
    expected,
  ].every(Boolean);
}

/** Інвентаризація п'яти тисяч позицій, з яких кожна п'ята має різницю, і зміна методу собівартості для всього складу. */
async function measureWarehouse(person: Person): Promise<boolean> {
  const warehouseId = await value(
    "SELECT w.id AS value FROM warehouses w JOIN sales s ON s.tenant_id = w.tenant_id WHERE w.is_default LIMIT 1",
  );
  await sql(
    DATABASE_URL,
    "UPDATE inventory_counts SET status = 'CANCELLED', cancelled_at = now() WHERE status = 'IN_PROGRESS'",
  );
  const start = await person.call("POST", "/api/inventory", { warehouseId, categoryId: null, comment: null });
  const { id } = JSON.parse(start.text) as { id: string };
  // Підрахунок веде людина, тож він записаний одразу, а міряється те, що робить сервер.
  await sql(
    DATABASE_URL,
    `WITH counted AS (
       UPDATE inventory_items i SET expected_quantity = k.quantity, counted_at = now(),
         counted_quantity = GREATEST(k.quantity + CASE k.n % 10 WHEN 0 THEN -1 WHEN 5 THEN 1 ELSE 0 END, 0)
       FROM (
         SELECT item.id, COALESCE(b.quantity, 0) AS quantity, row_number() OVER (ORDER BY item.variant_id) AS n
         FROM inventory_items item LEFT JOIN stock_balances b ON b.variant_id = item.variant_id AND b.warehouse_id = $2 WHERE item.count_id = $1
       ) k WHERE i.id = k.id AND k.n <= 5000 RETURNING i.id
     )
     UPDATE inventory_counts SET items_counted = (SELECT COUNT(*) FROM counted) WHERE id = $1`,
    [id, warehouseId],
  );
  const review = await person.call("GET", `/inventory/${id}/review`);
  const apply = await person.call("POST", `/api/inventory/${id}/apply`);
  const costing: number[] = [];
  for (const method of ["FIFO", "WEIGHTED_AVERAGE"])
    costing.push((await person.call("POST", "/api/settings/costing", { method, confirmation: "ЗМІНИТИ" })).ms);
  return [
    report("Інвентаризація: початок", [start.ms], 3_000, start.size),
    report("Інвентаризація: підсумок", [review.ms], PAGE_LIMIT_MS, review.size),
    report("Інвентаризація 5 000 позицій: запис", [apply.ms], 8_000, apply.size),
    report("Зміна методу собівартості", costing, 5_000, 0),
  ].every(Boolean);
}

/** Десять людей одночасно: хтось продає, хтось дивиться списки й аналітику. Межа стосується кожної відповіді окремо. */
async function measureTogether(person: Person): Promise<boolean> {
  const items = await sellable();
  const work = [
    ...Array.from({ length: 4 }, () => async () => (await person.call("POST", "/api/sales", saleBody(items)())).ms),
    ...["/?period=30d", "/products", "/stock", "/sales", "/reports?period=30d", "/finance?period=30d"].map(
      (address) => async () => (await person.call("GET", address)).ms,
    ),
  ];
  const times = (
    await Promise.all(work.map(async (step) => [await step(), await step(), await step(), await step(), await step()]))
  ).flat();
  return report("Десять людей одночасно", times, 1_500, 0);
}

async function main(): Promise<boolean> {
  const env = {
    ...process.env,
    DATABASE_URL,
    PORT: String(PORT),
    APP_URL: BASE,
    NODE_ENV: "production" as const,
    REGISTRATION_MODE: "open",
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    S3_ENDPOINT: "",
  };
  if (!keep) {
    const admin = DATABASE_URL.replace(/\/[^/?]+_perf/, "/postgres");
    await sql(admin, `DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await sql(admin, `CREATE DATABASE "${database}"`);
  }
  const migrated = spawnSync(process.execPath, ["scripts/migrate.ts"], { cwd: root, env, encoding: "utf8" });
  if (migrated.status !== 0) throw new Error(migrated.stdout + migrated.stderr);
  const server = spawn(process.execPath, [".next/standalone/server.js"], {
    cwd: root,
    env,
    stdio: ["ignore", "ignore", "inherit"],
  });
  try {
    for (
      let attempt = 0;
      !(await fetch(`${BASE}/api/ready`).then(
        ({ ok }) => ok,
        () => false,
      ));
      attempt++
    ) {
      if (attempt > 60) throw new Error("Застосунок не став готовим за 30 с.");
      await sleep(500);
    }
    const owner = await Person.signIn("perf@example.test", "Велика крамниця");
    if (!keep) {
      const started = performance.now();
      await fill();
      console.log(`Базу наповнено за ${((performance.now() - started) / 1000).toFixed(0)} с.`);
    }
    const rows = await sql<{ name: string; count: number }>(
      DATABASE_URL,
      "SELECT relname AS name, n_live_tup::int AS count FROM pg_stat_user_tables WHERE relname IN ('product_variants', 'sales', 'sale_items', 'stock_movements', 'purchase_items', 'audit_logs') ORDER BY 1",
    );
    console.log(rows.map(({ name, count }) => `${name} ${count}`).join(", "));

    const wanted = (name: string): boolean => !only || name.includes(only);
    let good = true;
    for (const probe of await probes()) if (wanted(probe.name)) good = (await measure(owner, probe)) && good;
    if (wanted("Десять людей одночасно")) good = (await measureTogether(owner)) && good;
    if (wanted("Імпорт")) good = (await measureImport(owner)) && good;
    if (wanted("Інвентаризація")) good = (await measureWarehouse(owner)) && good;

    // Чужий обсяг не має впливати на малу організацію.
    const neighbour = await Person.signIn("neighbour@example.test", "Мала крамниця");
    for (const address of ["/?period=30d", "/products", "/sales", "/stock/movements"]) {
      const name = `Сусідня порожня організація ${address.split("?")[0]}`;
      if (wanted(name)) good = (await measure(neighbour, { name, address, limit: 150 })) && good;
    }

    const audit = await owner.json<{
      stock: unknown[];
      saleTotals: number;
      salePayments: number;
      returnPayments: number;
      layers: number;
    }>("GET", "/api/settings/integrity");
    const consistent =
      audit.stock.length + audit.saleTotals + audit.salePayments + audit.returnPayments + audit.layers === 0;
    console.log(
      consistent
        ? "✓ Облік сходиться: залишки, чеки, оплати й повернення"
        : `✘ Облік не сходиться: ${JSON.stringify(audit).slice(0, 300)}`,
    );
    return good && consistent;
  } finally {
    server.kill();
  }
}

process.exitCode = (await main()) ? 0 : 1;
