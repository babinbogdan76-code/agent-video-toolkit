import type { Page } from "@playwright/test";
import type { PermissionKey, RoleKey } from "@/lib/permissions";
import { PURCHASE_PRICES, fill } from "./support/filled";
import { expect, started, guest as test } from "./support/fixtures";
import { query } from "./support/shop";

interface Member {
  role: Exclude<RoleKey, "OWNER">;
  /** Дозволи, яких типова роль не має. Нетипові набори найчастіше й лишають посилання, що ведуть у відмову. */
  extra: PermissionKey[];
  /** Чи відкрито людині лише одну категорію товарів. */
  limited: boolean;
  /** Куди обхід має дійти, щоб перевірка чогось варта була. */
  reaches: string[];
}

const MEMBERS: Record<string, Member> = {
  "менеджер однієї категорії": {
    role: "MANAGER",
    extra: [],
    limited: true,
    reaches: ["/products/:id", "/products/:id/edit", "/stock/movements"],
  },
  "адміністратор однієї категорії": {
    role: "ADMIN",
    extra: ["costs.view"],
    limited: true,
    reaches: ["/products/:id", "/stock/movements", "/stock/operation?type=WRITE_OFF"],
  },
  "працівник зі складом і фінансами": {
    role: "EMPLOYEE",
    extra: ["stock.view", "stock.transfer", "dashboard.view", "finance.view", "costs.view"],
    limited: false,
    reaches: ["/products/:id", "/stock/movements", "/expenses", "/reports/categories"],
  },
};

/** Адреса без ідентифікаторів: сторінку одного виду досить відкрити раз. */
const kind = (path: string): string => path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id").replace(/#.*/, "");

/** Чи відмовили людині на цій сторінці. */
async function refuses(page: Page, path: string): Promise<boolean> {
  await page.goto(path);
  await started(page);
  await expect(page.locator("[data-slot=loading-screen]")).toHaveCount(0);
  const title = await page.locator("h1").first().innerText();
  return /^(Немає доступу|Сторінку не знайдено)$/.test(title);
}

const links = (page: Page): Promise<string[]> =>
  page.locator("a[href^='/']").evaluateAll((all) => all.map((link) => link.getAttribute("href")!));

/** Усе, куди ведуть посилання відкритої сторінки, разом із тими, що сховані в меню. */
async function destinations(page: Page): Promise<string[]> {
  const found = await links(page);
  // Вікно додавання, відкрите самою адресою, закриває сторінку під собою.
  if ((await page.locator("[role=dialog]").count()) > 0) return found;
  for (const button of await page.locator("button[aria-haspopup=menu]:visible").all()) {
    await button.click();
    await page.locator("[role=menu]").waitFor();
    found.push(...(await links(page)));
    await page.keyboard.press("Escape");
    await expect(page.locator("[role=menu]")).toHaveCount(0);
  }
  return found.filter((path) => !path.startsWith("/api/"));
}

for (const [title, member] of Object.entries(MEMBERS))
  test(`посилання ведуть лише туди, куди пускають, а прихованого не видно: ${title}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const { shop } = await fill();
    const { client, memberId } = await shop.employee(member.role);
    const [role] = await query<{ id: string; permissions: PermissionKey[] }>(
      `SELECT r.id, array_agg(p.permission_key) AS permissions FROM roles r JOIN role_permissions p ON p.role_id = r.id
        WHERE r.tenant_id = $1 AND r.key = $2 GROUP BY r.id`,
      [shop.tenantId, member.role],
    );
    await shop.call("PUT", `/api/roles/${role!.id}`, { permissions: [...role!.permissions, ...member.extra] });
    const [foreign] = await query<{ name: string }>(
      "SELECT name FROM products WHERE tenant_id = $1 AND category_id IS NULL",
      [shop.tenantId],
    );
    if (member.limited) {
      const [category] = await query<{ id: string }>("SELECT id FROM categories WHERE tenant_id = $1", [shop.tenantId]);
      await shop.call("PUT", `/api/users/${memberId}`, {
        roleId: role!.id,
        status: "ACTIVE",
        categoryScope: [category!.id],
      });
    }

    const context = await browser.newContext({
      storageState: await client.http.storageState(),
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const problems: string[] = [];
    /** Сторінки, які називають товар поза дозволеною категорією, і ті, на яких є закупівельні ціни. */
    const foreignOn: string[] = [];
    const costsOn: string[] = [];
    page.on("response", (response) => {
      const { pathname } = new URL(response.url());
      if (response.status() === 403 && pathname.startsWith("/api/"))
        problems.push(`${kind(new URL(page.url()).pathname)} просить недозволене: ${kind(pathname)}`);
    });
    // Спершу перевіряємо саму перевірку: закрита сторінка має виглядати відмовою.
    expect(await refuses(page, "/purchases")).toBe(true);

    const from = new Map([
      ["/", "початок"],
      ["/more", "початок"],
    ]);
    const seen = new Set<string>();
    // Знайдене дописується в кінець, і цикл доходить і до нього.
    for (const [path, source] of from) {
      if (seen.has(kind(path))) continue;
      seen.add(kind(path));
      if (await refuses(page, path)) {
        problems.push(`${source} веде на ${kind(path)}`);
        continue;
      }
      // У вмісті сторінки є й дані для скриптів: сховане від очей теж не має потрапляти на чужий телефон.
      const content = await page.content();
      if (content.includes(foreign!.name)) foreignOn.push(kind(path));
      if (PURCHASE_PRICES.test(content)) costsOn.push(kind(path));
      for (const next of await destinations(page)) if (!from.has(next)) from.set(next, kind(path));
    }
    expect([...seen]).toEqual(expect.arrayContaining(member.reaches));
    expect(problems).toEqual([]);
    // Кому дозволено, той їх бачить: отже, перевірка шукає те, що справді могло б витекти.
    if (member.limited) expect(foreignOn).toEqual([]);
    else expect(foreignOn).toContain("/products");
    if (member.extra.includes("costs.view")) expect(costsOn).toContain("/products");
    else expect(costsOn).toEqual([]);
    await context.close();
    await shop.http.dispose();
  });
