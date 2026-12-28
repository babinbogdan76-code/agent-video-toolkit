import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, isPhone, open, test as base, watch } from "./support/fixtures";
import { Shop } from "./support/shop";

const today = new Date().toISOString().slice(0, 10);

/** Одна крамниця з даними кожного виду на весь процес: сторінки її лише читають. */
const test = base.extend<object, { filled: { shop: Shop; paths: string[] } }>({
  filled: [
    async ({}, provide) => {
      const shop = await Shop.create();
      const category = (await shop.call("POST", "/api/categories", { name: "Посуд і кухонне приладдя", parentId: "" })).id;
      const supplierId = (await shop.call("POST", "/api/suppliers", { name: "Гончарна майстерня «Полтавський глечик»", contactName: "Олексій", phone: "+380 67 123 45 67", email: "", address: "", currency: "UAH", notes: "" })).id;
      const jug = await shop.product({ name: "Глечик керамічний ручної роботи з дуже довгою назвою для перевірки перенесення", categoryId: category, price: "1249,50", cost: "480", quantity: "7", barcode: "4820000000017" });
      const low = await shop.product({ name: "Чашка", minStock: "5", quantity: "2" });
      const item = { variantId: jug.variantId, quantity: "5", unitPrice: "480" };
      const purchase = (await shop.call("POST", "/api/purchases", {
        supplierId, warehouseId: shop.warehouseId, orderDate: today, expectedDate: "", currency: "USD", exchangeRate: "41,50", allocationMethod: "BY_VALUE", comment: "Терміново",
        items: [item], costs: [{ type: "SHIPPING", amount: "35", currency: "UAH", exchangeRate: "1", comment: "" }], place: true,
      })).id;
      const sale = ((await (await shop.sell(jug, "2", "2499")).json()) as { id: string }).id;
      await shop.sell(low);
      const inventory = (await shop.call("POST", "/api/inventory", { warehouseId: shop.warehouseId, categoryId: "", comment: "" })).id;
      await shop.call("POST", `/api/inventory/${inventory}/items`, { variantId: jug.variantId, quantity: "4" });
      await shop.employee("MANAGER");
      const paths = [
        "/", "/products", `/products/${jug.id}`, `/products/${jug.id}/edit`, "/products/new", "/products/categories", "/sale", "/sales", `/sales/${sale}`, `/sales/${sale}/return`, "/returns",
        "/stock", "/stock/movements", "/stock/operation?type=WRITE_OFF", "/inventory", `/inventory/${inventory}`, `/inventory/${inventory}/review`, "/purchases", "/purchases/new", `/purchases/${purchase}`,
        `/purchases/${purchase}/edit`, `/purchases/${purchase}/receive`, "/suppliers", `/suppliers/${supplierId}`, "/calculator", "/finance", "/expenses", "/expenses/categories", "/reports", "/reports/categories",
        "/data", "/data/import", "/notifications", "/more", "/settings", "/settings/organization", "/settings/warehouses", "/settings/rates", "/settings/costing", "/settings/notifications", "/settings/users",
        "/settings/roles", "/settings/audit", "/settings/integrity", "/settings/profile", "/settings/install",
      ];
      await provide({ shop, paths });
      await shop.http.dispose();
    },
    { scope: "worker" },
  ],
  storageState: async ({ filled }, provide) => provide(await filled.shop.http.storageState()),
});

/** Вміст, ширший за екран: на телефоні сторінка не повинна прокручуватися вбік. Графікам дається час перемалюватися. */
const overflow = (page: Page): Promise<string | null> =>
  page.evaluate(async () => {
    const limit = document.documentElement.clientWidth;
    for (let wait = 0; document.documentElement.scrollWidth > limit && wait < 10; wait++) await new Promise((resolve) => setTimeout(resolve, 100));
    if (document.documentElement.scrollWidth <= limit) return null;
    const wide = [...document.querySelectorAll("body *")].filter((element) => element.getBoundingClientRect().right > limit + 1).at(-1);
    return `${document.documentElement.scrollWidth} > ${limit}: ${wide?.outerHTML.slice(0, 160) ?? ""}`;
  });

/** Темна тема відрізняється лише кольорами, тому в ній перевіряється контраст. */
async function violations(page: Page, theme: "light" | "dark" = "light"): Promise<string[]> {
  const axe = new AxeBuilder({ page });
  const { violations: found } = await (theme === "dark" ? axe.withRules(["color-contrast"]) : axe.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])).analyze();
  return found.flatMap(({ id, nodes }) => nodes.slice(0, 3).map((node) => `${id}: ${node.html.slice(0, 160)} (${node.any[0]?.message ?? node.all[0]?.message ?? ""})`));
}

/** Сторінки поділено на частини, щоб вони перевірялися паралельно. */
const PARTS = 4;
for (let part = 0; part < PARTS; part++) {
  for (const theme of ["light", "dark"] as const) {
    test(`${theme === "light" ? "доступність і ширина сторінок" : "контраст сторінок у темній темі"}, частина ${part + 1}`, async ({ page, filled }) => {
      test.setTimeout(90_000);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const problems: Record<string, unknown> = {};
      for (const path of filled.paths.filter((_, index) => index % PARTS === part)) {
        await open(page, path);
        await expect(page.locator("main h1").first(), path).toBeVisible();
        const found = await violations(page, theme);
        for (const width of theme === "dark" ? [] : isPhone(page) ? [320, 375, 430, 768] : [1024, 1440]) {
          await page.setViewportSize({ width, height: 800 });
          const wide = await overflow(page);
          if (wide) found.push(`ширина ${width}: ${wide}`);
        }
        if (theme === "light") await page.setViewportSize(isPhone(page) ? { width: 393, height: 852 } : { width: 1440, height: 900 });
        if (found.length > 0) problems[path.replace(/[0-9a-f-]{36}/, ":id")] = found;
      }
      expect(problems).toEqual({});
    });
  }
}

test("порожній облік: кожна сторінка пояснює, з чого почати", async ({ browser }) => {
  const shop = await Shop.create();
  const context = await browser.newContext({ storageState: await shop.http.storageState(), reducedMotion: "reduce" });
  const page = await context.newPage();
  const problems = watch(page);
  const found: Record<string, unknown> = {};
  for (const path of ["/", "/products", "/products/categories", "/sale", "/sales", "/returns", "/stock", "/stock/movements", "/inventory", "/purchases", "/purchases/new", "/suppliers", "/finance", "/expenses", "/reports", "/reports/categories", "/notifications"]) {
    await open(page, path);
    const issues = [...(await violations(page)), await overflow(page)].filter(Boolean);
    const text = await page.locator("main").innerText();
    if (/NaN|Infinity|undefined|null|Invalid/.test(text)) issues.push(`недоречний текст: ${text.match(/.{0,40}(NaN|Infinity|undefined|null|Invalid).{0,20}/)?.[0]}`);
    if (issues.length > 0) found[path] = issues;
  }
  expect(found).toEqual({});
  expect(problems).toEqual([]);
  await context.close();
});
