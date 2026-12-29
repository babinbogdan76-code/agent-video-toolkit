import { randomUUID } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import type { APIResponse } from "@playwright/test";
import type { PermissionKey } from "@/lib/permissions";
import { today } from "../support/dates";
import { expect, guest } from "./support/fixtures";
import { Client, Shop, query } from "./support/shop";

/**
 * Доступ до кожного маршруту API перевіряється за таблицею. Її звіряють із файлами маршрутів,
 * тому новий маршрут без рядка тут зупинить тести.
 */
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
type Ids = Record<string, string>;
interface Rule {
  /** Потрібний дозвіл; member: будь-який учасник організації; user: будь-хто, хто увійшов; public: усі. */
  needs: PermissionKey | "member" | "user" | "public";
  body?: (ids: Ids) => unknown;
  /** Маршрут не приймає жодного ідентифікатора: чужих даних він торкнутися не може. */
  own?: true;
  idempotent?: true;
}

const variant = (over: object = {}) => ({
  sku: "",
  barcode: "",
  color: "",
  size: "",
  model: "",
  configuration: "",
  purchasePrice: "1",
  purchaseCurrency: "UAH",
  salePrice: "2",
  saleCurrency: "UAH",
  minStock: "0",
  weightKg: "",
  storageLocation: "",
  openingQuantity: "",
  ...over,
});
const product = (ids: Ids) => ({
  name: "Чужий товар",
  description: "",
  categoryId: ids.category,
  supplierId: ids.supplier,
  unit: "PCS",
  notes: "",
  variants: [variant()],
});
const purchase = (ids: Ids) => ({
  supplierId: ids.supplier,
  warehouseId: ids.warehouse,
  orderDate: today(),
  expectedDate: "",
  currency: "UAH",
  exchangeRate: "1",
  allocationMethod: "BY_VALUE",
  comment: "",
  items: [{ variantId: ids.variant, quantity: "1", unitPrice: "1" }],
  costs: [],
  place: false,
});
const payment = {
  direction: "OUT",
  method: "CASH",
  amount: "1",
  currency: "UAH",
  exchangeRate: "1",
  settledAmount: "",
  paidAt: today(),
  comment: "",
};
const expense = (ids: Ids) => ({
  categoryId: ids.expenseCategory,
  amount: "1",
  currency: "UAH",
  exchangeRate: "1",
  expenseDate: today(),
  description: "",
  supplierId: "",
  payment: null,
});
const calculation = (ids: Ids) => ({
  title: "Чужий розрахунок",
  supplierId: ids.supplier,
  input: {
    unitPrice: "1",
    priceCurrency: "CNY",
    quantity: "1",
    unitWeight: "0",
    deliveryPerKg: "0",
    deliveryCurrency: "USD",
    packagingPerUnit: "0",
    packagingCurrency: "CNY",
    commissionPercent: "0",
    commissionFixed: "0",
    commissionCurrency: "USD",
    rates: { USD: "41", EUR: null, CNY: "5,7" },
    salePrice: "",
  },
});
const supplier = {
  name: "Чужий постачальник",
  contactName: "",
  phone: "",
  email: "",
  address: "",
  currency: "UAH",
  notes: "",
};
const notificationSettings = {
  notifyLowStock: true,
  notifyOutOfStock: true,
  notifySlowMoving: true,
  notifyPurchases: true,
  notifyInventory: true,
  notifyFailures: true,
  notifySystem: true,
  reminderFrequency: "ONCE",
  slowMovingDays: 60,
};

const RULES: Record<string, Rule> = {
  "GET health": { needs: "public" },
  "GET ready": { needs: "public" },
  "POST auth/login": { needs: "public" },
  "POST auth/register": { needs: "public" },
  "POST auth/logout": { needs: "public" },
  "POST auth/forgot-password": { needs: "public" },
  "POST auth/reset-password": { needs: "public" },
  "POST invitations/accept": { needs: "public" },

  "POST auth/change-password": {
    needs: "user",
    own: true,
    body: () => ({ currentPassword: "неправильний", newPassword: "ще-один-пароль-55" }),
  },
  "DELETE auth/sessions": { needs: "user", own: true },
  "DELETE auth/sessions/[sessionId]": { needs: "user" },
  "PUT profile": { needs: "user", own: true, body: () => ({ name: "Нове ім'я" }) },
  "POST organizations": { needs: "user", own: true, body: () => ({ name: "Друга крамниця" }) },
  "POST organizations/active": { needs: "user", body: (ids) => ({ id: ids.tenant }) },

  "GET notifications": { needs: "member", own: true },
  "GET notifications/summary": { needs: "member", own: true },
  "POST notifications/read": { needs: "member", own: true, body: () => ({ ids: "all" }) },
  "GET operations/[key]": { needs: "member", own: true },
  "DELETE operations/[key]": { needs: "member", own: true },

  "GET catalog/search": { needs: "products.view", own: true },
  "GET catalog/barcode/[code]": { needs: "products.view", own: true },
  "POST catalog/items": { needs: "products.view", own: true, body: (ids) => ({ ids: [ids.variant] }) },
  "GET photos/[id]": { needs: "products.view" },
  "DELETE photos/[id]": { needs: "products.manage" },
  "POST products": { needs: "products.manage", body: product, idempotent: true },
  "PUT products/[id]": {
    needs: "products.manage",
    body: (ids) => ({ ...product(ids), categoryId: "", supplierId: "", variants: [variant({ id: ids.variant })] }),
  },
  "POST products/[id]/duplicate": { needs: "products.manage", idempotent: true },
  "POST products/[id]/photos": { needs: "products.manage" },
  "PATCH products/[id]/photos": { needs: "products.manage", body: (ids) => ({ ids: [ids.photo] }) },
  "POST products/bulk": {
    needs: "products.manage",
    body: (ids) => ({ action: "price", ids: [ids.product], percent: "50" }),
  },
  "POST categories": { needs: "products.manage", body: (ids) => ({ name: "Чужа", parentId: ids.category }) },
  "PUT categories/[id]": { needs: "products.manage", body: () => ({ name: "Чужа", parentId: "" }) },
  "DELETE categories/[id]": { needs: "products.manage" },

  "POST suppliers": { needs: "suppliers.manage", own: true, body: () => supplier },
  "PUT suppliers/[id]": { needs: "suppliers.manage", body: () => supplier },
  "DELETE suppliers/[id]": { needs: "suppliers.manage" },
  "POST suppliers/[id]/archive": { needs: "suppliers.manage", body: () => ({ archived: true }) },

  "POST purchases": { needs: "purchases.manage", body: purchase, idempotent: true },
  "PUT purchases/[id]": { needs: "purchases.manage", body: purchase },
  "PATCH purchases/[id]": { needs: "purchases.manage", body: () => ({ comment: "Чужий", expectedDate: "" }) },
  "DELETE purchases/[id]": { needs: "purchases.manage" },
  "POST purchases/[id]/place": { needs: "purchases.manage" },
  "POST purchases/[id]/cancel": { needs: "purchases.manage" },
  "POST purchases/[id]/close": { needs: "purchases.manage", idempotent: true },
  "POST purchases/[id]/receive": {
    needs: "purchases.receive",
    idempotent: true,
    body: (ids) => ({ warehouseId: ids.warehouse, comment: "", items: [{ itemId: ids.purchaseItem, quantity: "1" }] }),
  },
  "POST purchases/[id]/payments": { needs: "purchases.pay", body: () => payment, idempotent: true },
  "DELETE purchases/[id]/payments/[paymentId]": { needs: "purchases.pay" },
  "POST calculations": { needs: "purchases.manage", body: calculation },
  "PUT calculations/[id]": { needs: "purchases.manage", body: calculation },
  "DELETE calculations/[id]": { needs: "purchases.manage" },

  "POST stock/operations": {
    needs: "stock.view",
    idempotent: true,
    body: (ids) => ({
      type: "WRITE_OFF",
      warehouseId: ids.warehouse,
      reason: "Чуже",
      items: [{ variantId: ids.variant, quantity: "1" }],
    }),
  },
  "POST sales": {
    needs: "sales.create",
    idempotent: true,
    body: (ids) => ({
      warehouseId: ids.warehouse,
      items: [{ variantId: ids.variant, quantity: "1", discount: null }],
      discount: null,
      payments: [{ method: "CASH", amount: "150" }],
      cashReceived: "",
      comment: "",
      expectedTotal: "150",
    }),
  },
  "POST sales/[id]/returns": {
    needs: "returns.create",
    idempotent: true,
    body: (ids) => ({
      reason: "OTHER",
      comment: "",
      items: [{ saleItemId: ids.saleItem, quantity: "1", condition: "RESALABLE" }],
      refunds: [{ method: "CASH", amount: "150" }],
      exchange: null,
    }),
  },

  "POST expenses": { needs: "expenses.manage", body: expense, idempotent: true },
  "PUT expenses/[id]": { needs: "expenses.manage", body: expense },
  "DELETE expenses/[id]": { needs: "expenses.manage" },
  "POST expenses/[id]/pay": {
    needs: "expenses.manage",
    body: () => ({ method: "CASH", paidAt: today() }),
    idempotent: true,
  },
  "POST expense-categories": { needs: "expenses.manage", own: true, body: () => ({ name: "Чужа", isOperating: true }) },
  "PUT expense-categories/[id]": { needs: "expenses.manage", body: () => ({ name: "Чужа", isOperating: true }) },
  "DELETE expense-categories/[id]": { needs: "expenses.manage" },

  "POST inventory": {
    needs: "inventory.count",
    body: (ids) => ({ warehouseId: ids.warehouse, categoryId: "", comment: "" }),
    idempotent: true,
  },
  "GET inventory/[id]/items": { needs: "stock.view" },
  "POST inventory/[id]/items": {
    needs: "inventory.count",
    body: (ids) => ({ variantId: ids.variant, quantity: "1" }),
    idempotent: true,
  },
  "GET inventory/[id]/summary": { needs: "stock.view" },
  "POST inventory/[id]/apply": { needs: "inventory.approve", idempotent: true },
  "POST inventory/[id]/cancel": { needs: "inventory.count" },

  "POST import": { needs: "data.import", own: true },
  "GET import/template": { needs: "data.import", own: true },
  "POST import/[id]/preview": { needs: "data.import", body: () => ({ mapping: { name: 0 } }) },
  "POST import/[id]/commit": {
    needs: "data.import",
    idempotent: true,
    body: () => ({ existing: "update", expected: { created: 1, variants: 1, updated: 0, errors: 0 } }),
  },
  "GET export/[dataset]": { needs: "data.export", own: true },

  "POST warehouses": { needs: "settings.manage", own: true, body: () => ({ name: "Ще один", address: "" }) },
  "PUT warehouses/[id]": { needs: "settings.manage", body: () => ({ name: "Чужий", address: "" }) },
  "DELETE warehouses/[id]": { needs: "settings.manage" },
  "POST warehouses/[id]/default": { needs: "settings.manage" },
  "PUT settings/organization": {
    needs: "settings.manage",
    own: true,
    body: () => ({ name: "Нова назва", timezone: "Europe/Kyiv", allowNegativeStock: false }),
  },
  "PUT settings/rates": { needs: "settings.manage", own: true, body: () => ({ USD: "41", EUR: "", CNY: "" }) },
  "PUT settings/notifications": { needs: "settings.manage", own: true, body: () => notificationSettings },
  "POST settings/costing": {
    needs: "settings.manage",
    own: true,
    body: () => ({ method: "FIFO", confirmation: "ЗМІНИТИ" }),
  },
  "GET settings/integrity": { needs: "settings.manage", own: true },
  "POST settings/integrity": { needs: "settings.manage", own: true },

  "POST backups": { needs: "settings.manage", own: true },

  "PUT users/[id]": {
    needs: "users.manage",
    body: (ids) => ({ roleId: ids.role, status: "DISABLED", categoryScope: [] }),
  },
  "POST users/[id]/reset-link": { needs: "users.manage" },
  "POST users/invitations": {
    needs: "users.manage",
    body: (ids) => ({ email: "stranger@example.test", roleId: ids.role }),
  },
  "DELETE users/invitations/[id]": { needs: "users.manage" },
  "PUT roles/[id]": { needs: "users.manage", body: () => ({ permissions: ["products.view"] }) },
};

/** Що саме означає [id] у маршруті. */
const RESOURCE: Record<string, string> = {
  products: "product",
  photos: "photo",
  categories: "category",
  suppliers: "supplier",
  purchases: "purchase",
  calculations: "calculation",
  sales: "sale",
  expenses: "expense",
  "expense-categories": "expenseCategory",
  inventory: "inventory",
  import: "import",
  warehouses: "warehouse",
  users: "member",
  "users/invitations": "invitation",
  roles: "role",
};
const resource = (route: string): string => RESOURCE[route.slice(0, route.indexOf("/[id]"))]!;
const url = (route: string, ids: Ids): string =>
  `/api/${route}`
    .replace("[id]", () => ids[resource(route)]!)
    .replace("[paymentId]", ids.payment!)
    .replace("[sessionId]", ids.session!)
    .replace("[key]", randomUUID())
    .replace("[code]", "4820000000017")
    .replace("[dataset]", "products");

const routes = Object.entries(RULES).map(([name, rule]) => {
  const [method, route] = name.split(" ") as [Method, string];
  return { name, method, route, ...rule };
});
const call = (client: Client, { method, route, body }: (typeof routes)[number], ids: Ids): Promise<APIResponse> =>
  client.send(method, url(route, ids), body?.(ids));

/** Одночасно не більше кількох запитів: перевіряємо доступ, а не навантаження. */
async function each<T>(
  list: typeof routes,
  work: (route: (typeof routes)[number]) => Promise<T>,
): Promise<Record<string, T>> {
  const result: Record<string, T> = {};
  for (let start = 0; start < list.length; start += 6) {
    await Promise.all(list.slice(start, start + 6).map(async (route) => (result[route.name] = await work(route))));
  }
  return result;
}
const statuses = (client: Client, list: typeof routes, ids: Ids) =>
  each(list, async (route) => (await call(client, route, ids)).status());
const all = (list: typeof routes, status: number) => Object.fromEntries(list.map(({ name }) => [name, status]));

/** Відбиток усіх даних організації: будь-яка зміна робить його іншим. */
async function fingerprint(tenantId: string): Promise<Record<string, string>> {
  const tables = await query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.columns WHERE column_name = 'tenant_id' AND table_schema = 'public' AND table_name <> 'idempotency_keys'",
  );
  const result: Record<string, string> = {};
  for (const { table_name: table } of tables) {
    const [row] = await query<{ hash: string }>(
      `SELECT COUNT(*) || ':' || COALESCE(md5(string_agg(t::text, '|' ORDER BY t::text)), '') AS hash FROM "${table}" t WHERE tenant_id = $1`,
      [tenantId],
    );
    result[table] = row!.hash;
  }
  return result;
}

/** Крамниця, у якій є запис кожного виду. */
async function fullShop(): Promise<{ shop: Shop; ids: Ids }> {
  const shop = await Shop.create();
  const row = async (text: string, values: unknown[] = [shop.tenantId]): Promise<string> =>
    (await query<{ id: string }>(text, values))[0]!.id;
  const category = (await shop.call("POST", "/api/categories", { name: "Посуд", parentId: "" })).id;
  const supplierId = (await shop.call("POST", "/api/suppliers", supplier)).id;
  const item = await shop.product({ quantity: "20", categoryId: category, barcode: "4820000000017" });
  const photo = await shop.http.fetch(`/api/products/${item.id}/photos`, {
    method: "POST",
    data: readFileSync("public/icons/icon-192.png"),
    headers: { "content-type": "image/png" },
  });
  expect(photo.ok(), await photo.text()).toBe(true);
  const warehouse = (await shop.call("POST", "/api/warehouses", { name: "Другий", address: "" })).id;
  const order = (
    await shop.call("POST", "/api/purchases", {
      ...purchase({ supplier: supplierId, warehouse: shop.warehouseId, variant: item.variantId }),
      items: [{ variantId: item.variantId, quantity: "5", unitPrice: "10" }],
      place: true,
    })
  ).id;
  await shop.call("POST", `/api/purchases/${order}/payments`, payment);
  const sale = (await (await shop.sell(item)).json()) as { id: string };
  const expenseCategory = (await shop.call("POST", "/api/expense-categories", { name: "Зв'язок", isOperating: true }))
    .id;
  const spent = (await shop.call("POST", "/api/expenses", expense({ expenseCategory }))).id;
  const inventory = (
    await shop.call("POST", "/api/inventory", { warehouseId: shop.warehouseId, categoryId: "", comment: "" })
  ).id;
  const saved = (await shop.call("POST", "/api/calculations", calculation({ supplier: supplierId }))).id;
  const role = await row("SELECT id FROM roles WHERE tenant_id = $1 AND key = 'MANAGER'");
  await shop.call("POST", "/api/users/invitations", { email: `later-${randomUUID()}@example.test`, roleId: role });
  const file = await shop.http.fetch("/api/import", {
    method: "POST",
    data: Buffer.from("Назва;Ціна\nНовий товар;10\n"),
    headers: { "content-type": "application/octet-stream", "x-file-name": "goods.csv" },
  });
  expect(file.ok(), await file.text()).toBe(true);
  return {
    shop,
    ids: {
      tenant: shop.tenantId,
      category,
      supplier: supplierId,
      product: item.id,
      variant: item.variantId,
      warehouse,
      purchase: order,
      sale: sale.id,
      expenseCategory,
      expense: spent,
      inventory,
      calculation: saved,
      role,
      photo: await row("SELECT id FROM attachments WHERE tenant_id = $1"),
      purchaseItem: await row("SELECT id FROM purchase_items WHERE tenant_id = $1"),
      payment: await row("SELECT id FROM payments WHERE tenant_id = $1 AND kind = 'PURCHASE'"),
      saleItem: await row("SELECT id FROM sale_items WHERE tenant_id = $1"),
      member: (await shop.employee("MANAGER")).memberId,
      invitation: await row("SELECT id FROM invitations WHERE tenant_id = $1 AND accepted_at IS NULL"),
      import: await row("SELECT id FROM import_jobs WHERE tenant_id = $1"),
      session: await row("SELECT s.id FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = $1", [
        shop.email,
      ]),
    },
  };
}

guest("кожен маршрут API описано в таблиці доступу", () => {
  const files = globSync("src/app/api/**/route.ts").flatMap((file) => {
    const route = file
      .replaceAll("\\", "/")
      .replace(/^src\/app\/api\//, "")
      .replace(/\/route\.ts$/, "");
    return [
      ...readFileSync(file, "utf8").matchAll(
        /^export (?:const|function|async function) (GET|POST|PUT|PATCH|DELETE)\b/gm,
      ),
    ].map(([, method]) => `${method} ${route}`);
  });
  expect(Object.keys(RULES).sort()).toEqual(files.sort());
});

guest("без входу, без дозволу, з чужої організації та з чужого сайту дані недоступні", async () => {
  const { shop, ids } = await fullShop();
  const secured = routes.filter(({ needs }) => needs !== "public");
  const guarded = secured.filter(({ needs }) => needs !== "member" && needs !== "user");
  const before = await fingerprint(shop.tenantId);

  await guest.step("без входу: 401", async () => {
    expect(await statuses(await Client.open(), secured, ids)).toEqual(all(secured, 401));
  });

  await guest.step("працівник без дозволів: 403", async () => {
    // Окрема крамниця, щоб зміна ролі не впливала на відбиток даних.
    const other = await fullShop();
    const { client } = await other.shop.employee("EMPLOYEE");
    const [role] = await query<{ id: string }>("SELECT id FROM roles WHERE tenant_id = $1 AND key = 'EMPLOYEE'", [
      other.shop.tenantId,
    ]);
    await other.shop.call("PUT", `/api/roles/${role!.id}`, { permissions: [] });
    const state = await fingerprint(other.shop.tenantId);
    expect(await statuses(client, guarded, other.ids)).toEqual(all(guarded, 403));
    expect(await fingerprint(other.shop.tenantId)).toEqual(state);
  });

  await guest.step("власник іншої організації отримує ту саму відмову, що й для неіснуючого запису", async () => {
    const stranger = await Shop.create();
    const targeted = secured.filter(({ own }) => !own);
    const missing = Object.fromEntries(Object.keys(ids).map((name) => [name, randomUUID()]));
    const answers = (target: Ids) =>
      each(targeted, async (route) => {
        const response = await call(stranger, route, target);
        return `${response.status()} ${await response.text()}`;
      });
    const foreign = await answers(ids);
    expect(foreign).toEqual(await answers(missing));
    expect(Object.entries(foreign).filter(([, answer]) => !/^(403|404|422) /.test(answer))).toEqual([]);
    expect((await stranger.call<unknown[]>("POST", "/api/catalog/items", { ids: [ids.variant] })).length).toBe(0);
    expect(JSON.stringify(await stranger.call("GET", "/api/catalog/barcode/4820000000017"))).not.toContain(ids.variant);
  });

  await guest.step("запит з іншого сайту: 403, навіть із чинним сеансом", async () => {
    const mutating = secured.filter(({ method }) => method !== "GET");
    for (const origin of ["https://evil.example", "null", ""]) {
      const foreign = await Client.open(await shop.http.storageState());
      const result: Record<string, number> = {};
      for (const { name, method, route, body } of mutating) {
        const headers: Record<string, string> = { origin, "idempotency-key": randomUUID() };
        result[name] = (await foreign.http.fetch(url(route, ids), { method, data: body?.(ids), headers })).status();
      }
      expect(result, `Origin: ${origin || "відсутній"}`).toEqual(all(mutating, 403));
    }
  });

  expect(await fingerprint(shop.tenantId), "після всіх спроб дані організації не змінилися").toEqual(before);
});

guest("неправильні дані отримують зрозумілу відмову без технічних подробиць", async () => {
  const { shop, ids } = await fullShop();
  const problems: string[] = [];
  const check = async (name: string, response: APIResponse, expected: number): Promise<void> => {
    const text = await response.text();
    if (response.status() !== expected) problems.push(`${name}: ${response.status()} замість ${expected}`);
    if (/\n\s+at |node_modules|prisma|SELECT |stack/i.test(text))
      problems.push(`${name}: у відповіді є технічні подробиці: ${text.slice(0, 200)}`);
    if (!/[а-яіїєґ]/i.test((JSON.parse(text) as { error?: { message?: string } }).error?.message ?? ""))
      problems.push(`${name}: немає пояснення українською`);
  };
  for (const route of routes.filter(({ body, needs }) => body && needs !== "public")) {
    const path = url(route.route, ids);
    const send = (data: string, headers: Record<string, string> = {}) =>
      shop.http.fetch(path, {
        method: route.method,
        data,
        headers: { "content-type": "application/json", "idempotency-key": randomUUID(), ...headers },
      });
    await check(`${route.name}, зіпсований JSON`, await send("{"), 422);
    await check(`${route.name}, рядок замість об'єкта`, await send('"текст"'), 422);
    await check(
      `${route.name}, не JSON`,
      await send(JSON.stringify(route.body!(ids)), { "content-type": "text/plain" }),
      422,
    );
  }
  for (const route of routes.filter(({ idempotent }) => idempotent)) {
    await check(
      `${route.name}, без ключа операції`,
      await shop.http.fetch(url(route.route, ids), { method: route.method, data: route.body?.(ids) }),
      422,
    );
  }
  for (const route of routes.filter(({ route }) => route.includes("[id]"))) {
    await check(
      `${route.name}, неправильний id`,
      await shop.send(
        route.method,
        `/api/${route.route.replace("[id]", "1'%20OR%201=1").replace(/\[\w+\]/, randomUUID())}`,
        route.body?.(ids),
      ),
      404,
    );
  }
  expect(problems).toEqual([]);
});

guest("завеликий запит відхиляється", async () => {
  const shop = await Shop.create();
  const huge = await shop.send("POST", "/api/categories", { name: "а".repeat(3_000_000), parentId: "" });
  expect(huge.status()).toBe(422);
  const photo = await shop.http.fetch(`/api/products/${(await shop.product()).id}/photos`, {
    method: "POST",
    data: Buffer.alloc(13_000_000),
    headers: { "content-type": "image/png" },
  });
  expect(photo.status()).toBe(422);
});

guest("працівник із дозволом на окремі категорії не бачить решти товарів", async () => {
  const shop = await Shop.create();
  const allowed = (await shop.call("POST", "/api/categories", { name: "Посуд", parentId: "" })).id;
  const hidden = (await shop.call("POST", "/api/categories", { name: "Техніка", parentId: "" })).id;
  const cup = await shop.product({ name: "Чашка дозволена", categoryId: allowed });
  const drill = await shop.product({ name: "Дриль прихований", categoryId: hidden });
  const { client, memberId } = await shop.employee("EMPLOYEE");
  const [role] = await query<{ id: string }>("SELECT id FROM roles WHERE tenant_id = $1 AND key = 'EMPLOYEE'", [
    shop.tenantId,
  ]);
  await shop.call("PUT", `/api/users/${memberId}`, { roleId: role!.id, status: "ACTIVE", categoryScope: [allowed] });

  const found = JSON.stringify(await client.call("GET", "/api/catalog/search"));
  expect(found).toContain(cup.variantId);
  expect(found).not.toContain(drill.variantId);
  expect(found, "закупівельної ціни працівник не бачить").not.toMatch(/purchase_price":"|cost/);
  expect((await shop.sell(drill, "1", undefined, undefined, client)).status()).toBe(404);
  expect((await shop.sell(cup, "1", undefined, undefined, client)).status()).toBe(200);
});
