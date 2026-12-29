import type { Page } from "@playwright/test";
import { expect, open, test } from "./support/fixtures";
import { type Shop, query } from "./support/shop";

/** Лічба там, де зв'язок зникає: у підвалі, за металевими стелажами, між ангарами. */
async function startCount(shop: Shop, ...names: string[]): Promise<string> {
  for (const name of names) await shop.product({ name, quantity: "5", cost: "60" });
  const { id } = await shop.call("POST", "/api/inventory", {
    warehouseId: shop.warehouseId,
    categoryId: null,
    comment: "",
  });
  return id;
}

/** Що насправді записано в базі. */
async function recorded(id: string): Promise<Record<string, number>> {
  const rows = await query<{ name: string; counted: number }>(
    `SELECT p.name, i.counted_quantity::float8 AS counted FROM inventory_items i
     JOIN product_variants v ON v.id = i.variant_id JOIN products p ON p.id = v.product_id
     WHERE i.count_id = $1 AND i.counted_quantity IS NOT NULL ORDER BY p.name`,
    [id],
  );
  return Object.fromEntries(rows.map(({ name, counted }) => [name, counted]));
}

const row = (page: Page, name: string) => page.locator("main li").filter({ hasText: name });
const matches = (page: Page, name: string) => page.getByRole("button", { name: `${name}: збігається з обліком` });
const unsaved = (page: Page, text: string) => page.getByRole("status").filter({ hasText: `Не записано ${text}` });
const save = (page: Page) => page.locator("main").getByRole("button", { name: "Записати", exact: true });

async function enter(page: Page, name: string, quantity: string): Promise<void> {
  await row(page, name).getByRole("button").first().click();
  const dialog = page.getByRole("dialog", { name });
  await dialog.getByRole("textbox", { name: "Фактична кількість" }).fill(quantity);
  await dialog.getByRole("button", { name: "Записати" }).click();
  await expect(dialog).toBeHidden();
}

/** Зв'язок повернувся, і сторінка вже оновила дані. */
async function reconnect(page: Page, id: string): Promise<void> {
  const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === `/inventory/${id}`);
  await page.context().setOffline(false);
  await (await refreshed).finished();
  await expect(page.getByText("З'єднання відновлено")).toBeVisible();
}

test("без зв'язку пораховане лишається на екрані й на пристрої, а записується за згодою", async ({
  page,
  shop,
  context,
}) => {
  const id = await startCount(shop, "Глечик", "Миска", "Чашка");
  await open(page, `/inventory/${id}`);
  await context.setOffline(true);
  await enter(page, "Глечик", "7");
  await matches(page, "Миска").click();
  await expect(row(page, "Глечик")).toContainText(/7\sшт\..*надлишок 2\sшт\..*не записано/);
  await expect(row(page, "Миска")).toContainText(/5\sшт\..*збігається.*не записано/);
  await expect(unsaved(page, "2 товари")).toBeVisible();
  await expect(save(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Підсумок" })).toBeDisabled();
  await enter(page, "Глечик", "6");
  // Оновлення сторінки без мережі замінило б список сторінкою «Немає інтернету».
  await page.waitForTimeout(1_500);
  await expect(row(page, "Глечик")).toContainText(/6\sшт\..*не записано/);

  await reconnect(page, id);
  // iPhone вивантажив сторінку, поки людина розмовляла по телефону.
  await page.reload();
  await expect(unsaved(page, "2 товари")).toBeVisible();
  await expect(row(page, "Глечик")).toContainText(/6\sшт\..*не записано/);
  expect(await recorded(id), "без згоди нічого не записано").toEqual({});

  await save(page).click();
  await expect(page.getByText("Записано 2 товари", { exact: true })).toBeVisible();
  await expect(page.getByText("не записано", { exact: true })).toHaveCount(0);
  expect(await recorded(id)).toEqual({ Глечик: 6, Миска: 5 });
  await expect(page.getByText("Пораховано 2 із 3")).toBeVisible();
  await expect(page.getByRole("link", { name: "Підсумок" })).toBeVisible();
});

test("відповідь сервера загубилася: товар зараховано один раз", async ({ page, shop }) => {
  const id = await startCount(shop, "Глечик");
  const [{ sku }] = (await query<{ sku: string }>("SELECT sku FROM product_variants WHERE tenant_id = $1", [
    shop.tenantId,
  ])) as [{ sku: string }];
  await open(page, `/inventory/${id}`);
  const keys: string[] = [];
  await page.route(`**/api/inventory/${id}/items`, async (route) => {
    keys.push(route.request().headers()["idempotency-key"]!);
    const response = await route.fetch();
    if (keys.length === 1) await route.abort("connectionreset");
    else await route.fulfill({ response });
  });
  await page.getByRole("button", { name: "Сканувати", exact: true }).click();
  await page.getByLabel("Штрихкод або артикул").fill(sku);
  await page.getByRole("button", { name: "Ввести" }).click();
  await expect(page.getByRole("dialog").getByText(/^Глечик: 1\sшт\.$/)).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(new Set(keys).size).toBe(1);
  expect(await recorded(id)).toEqual({ Глечик: 1 });
});

test("сканер рахує відомий товар і без зв'язку, а про невідомий код каже прямо", async ({ page, shop, context }) => {
  const id = await startCount(shop, "Глечик", "Миска");
  const skus = await query<{ sku: string; name: string }>(
    "SELECT v.sku, p.name FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.tenant_id = $1",
    [shop.tenantId],
  );
  const skuOf = (name: string): string => skus.find((one) => one.name === name)!.sku;
  await open(page, `/inventory/${id}`);
  await page.getByRole("button", { name: "Сканувати", exact: true }).click();
  const scanner = page.getByRole("dialog");
  const scan = async (code: string): Promise<void> => {
    await scanner.getByLabel("Штрихкод або артикул").fill(code);
    await scanner.getByRole("button", { name: "Ввести" }).click();
  };
  await scan(skuOf("Глечик"));
  await expect(scanner.getByText(/^Глечик: 1\sшт\.$/)).toBeVisible();
  await context.setOffline(true);
  await scan(skuOf("Глечик"));
  await expect(scanner.getByText(/^Глечик: 2\sшт\., ще не записано$/)).toBeVisible();
  await scan(skuOf("Глечик"));
  await expect(scanner.getByText(/^Глечик: 3\sшт\., ще не записано$/)).toBeVisible();
  await expect(scanner.getByRole("textbox", { name: "Пораховано" })).toHaveValue("3");
  await scan(skuOf("Миска"));
  await expect(scanner.getByText(/не впізнано\. Товар не пораховано\./)).toBeVisible();
  await scanner.getByRole("button", { name: "Закрити сканер" }).click();
  await expect(unsaved(page, "1 товар")).toBeVisible();
  expect(await recorded(id)).toEqual({ Глечик: 1 });
  await reconnect(page, id);
  await save(page).click();
  await expect(page.getByText("Записано 1 товар", { exact: true })).toBeVisible();
  expect(await recorded(id)).toEqual({ Глечик: 3 });
});

test("підсумок чекає на незаписане і лише потім дозволяє змінити залишки", async ({ page, shop, context }) => {
  const id = await startCount(shop, "Глечик", "Миска");
  await open(page, `/inventory/${id}`);
  await context.setOffline(true);
  await enter(page, "Глечик", "3");
  await reconnect(page, id);
  await open(page, `/inventory/${id}/review`);
  await expect(unsaved(page, "1 товар")).toContainText("Без них підсумок неповний");
  const apply = page.getByRole("button", { name: "Застосувати" });
  await expect(apply).toBeDisabled();
  await save(page).click();
  await expect(apply).toBeEnabled();
  await expect(page.locator("main").getByText("−120 ₴").filter({ visible: true }).first()).toBeVisible();
  await apply.click();
  await expect(page).toHaveURL(`/inventory/${id}`);
  expect((await query("SELECT 1 FROM stock_movements WHERE reference_id = $1", [id])).length).toBe(1);
});

test("число, записане за мить до відкриття підсумку, у ньому є", async ({ page, shop }) => {
  const id = await startCount(shop, "Глечик", "Миска");
  await open(page, `/inventory/${id}`);
  let arrived = false;
  await page.route(`**/api/inventory/${id}/items`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    arrived = true;
    await route.continue();
  });
  await matches(page, "Глечик").click();
  await page.getByRole("link", { name: "Підсумок" }).click();
  const apply = page.getByRole("button", { name: "Застосувати" });
  await expect(apply).toBeDisabled();
  expect(arrived, "сервер числа ще не має").toBe(false);
  await expect(apply).toBeEnabled();
  await expect(page.locator("main")).toContainText(/Пораховано позицій\s*1 із 2/);
});

test("інвентаризацію завершили на іншому пристрої: незаписані числа не зникають мовчки", async ({
  page,
  shop,
  context,
}) => {
  const id = await startCount(shop, "Глечик", "Миска");
  const [{ variant }] = (await query<{ variant: string }>(
    "SELECT v.id AS variant FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.tenant_id = $1 AND p.name = 'Миска'",
    [shop.tenantId],
  )) as [{ variant: string }];
  await open(page, `/inventory/${id}`);
  await context.setOffline(true);
  await enter(page, "Глечик", "7");
  await shop.call("POST", `/api/inventory/${id}/items`, { variantId: variant, quantity: "5" });
  await shop.call("POST", `/api/inventory/${id}/apply`);
  await reconnect(page, id);
  const lost = unsaved(page, "1 товар");
  await expect(lost).toContainText(/інвентаризацію тим часом завершено.*Глечик: 7\sшт\./);
  await expect(
    row(page, "За обліком").filter({ hasText: "Глечик" }),
    "історія показує лише записане",
  ).not.toContainText("надлишок");
  await lost.getByRole("button", { name: "Прибрати" }).click();
  await expect(lost).toBeHidden();
  await page.getByRole("button", { name: "Повернути" }).click();
  await expect(lost).toBeVisible();
});

test("без зв'язку дотик до посилання чи пошук не прибирає списку з екрана", async ({ page, shop, context }) => {
  const id = await startCount(shop, "Глечик", "Миска");
  await open(page, `/inventory/${id}`);
  await context.setOffline(true);
  const notice = page.getByText("Немає зв'язку із сервером");
  await page.getByRole("link", { name: /^Не пораховано/ }).click();
  await expect(notice).toBeVisible();
  await page.getByRole("link", { name: "Товари", exact: true }).filter({ visible: true }).click();
  await page.getByRole("searchbox").fill("миск");
  await page.waitForTimeout(1_000);
  await expect(notice, "одне повідомлення на всі спроби").toHaveCount(1);
  await expect(page).toHaveURL(`/inventory/${id}`);
  await enter(page, "Глечик", "4");
  await expect(row(page, "Глечик")).toContainText(/4\sшт\..*не записано/);
  // Набране без зв'язку шукається, щойно він повернеться.
  await context.setOffline(false);
  await expect(page.getByText("З'єднання відновлено")).toBeVisible();
  await expect(notice, "застаріле повідомлення прибрано").toBeHidden({ timeout: 2_000 });
  await expect(page).toHaveURL(/\?q=/);
  await expect(row(page, "Глечик")).toBeHidden();
  await expect(row(page, "Миска")).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveValue("миск");
  await expect(unsaved(page, "1 товар")).toBeVisible();
});

test("вихід попереджає про незаписане і стирає його лише за згодою", async ({ page, shop, context }) => {
  const id = await startCount(shop, "Глечик");
  await open(page, `/inventory/${id}`);
  await context.setOffline(true);
  await enter(page, "Глечик", "4");
  await reconnect(page, id);
  await open(page, "/more");
  const leave = page.locator("main").getByRole("button", { name: "Вийти" });
  const dialog = page.getByRole("alertdialog", { name: "Вийти без запису підрахунку?" });
  await leave.click();
  await expect(dialog).toContainText("не записано 1 товар");
  await dialog.getByRole("button", { name: "Скасувати" }).click();
  await expect(dialog).toBeHidden();
  await open(page, `/inventory/${id}`);
  await expect(unsaved(page, "1 товар")).toBeVisible();
  await open(page, "/more");
  await leave.click();
  await dialog.getByRole("button", { name: "Вийти" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("stockflow:")))).toEqual(
    [],
  );
});

test("товар уже порахував хтось інший: його число не затирається", async ({ page, shop }) => {
  const id = await startCount(shop, "Глечик");
  const [{ variant }] = (await query<{ variant: string }>(
    "SELECT id AS variant FROM product_variants WHERE tenant_id = $1",
    [shop.tenantId],
  )) as [{ variant: string }];
  await open(page, `/inventory/${id}`);
  await shop.call("POST", `/api/inventory/${id}/items`, { variantId: variant, quantity: "9" });
  await enter(page, "Глечик", "4");
  await expect(page.getByText(/«Глечик»: тим часом уже записано 9\sшт\..*тому ваші 4\sшт\. не записано/)).toBeVisible();
  await expect(row(page, "Глечик")).toContainText(/9\sшт\./);
  expect(await recorded(id)).toEqual({ Глечик: 9 });
  // Тепер людина бачить чуже число і може виправити його свідомо.
  await enter(page, "Глечик", "13");
  await expect.poll(() => recorded(id)).toEqual({ Глечик: 13 });
});
