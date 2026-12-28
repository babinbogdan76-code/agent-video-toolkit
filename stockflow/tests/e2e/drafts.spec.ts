import type { Page } from "@playwright/test";
import { today } from "../support/dates";
import { expect, open, test } from "./support/fixtures";
import { type Shop, query } from "./support/shop";

/** iPhone вивантажує сторінку, коли людина переходить в інший застосунок. Для форми це те саме, що перезавантаження. */
const restored = (page: Page) => page.getByText("Відновлено незавершену форму");
const deviceKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("stockflow:")));
const count = async (table: "purchases" | "products", shop: Shop): Promise<number> =>
  Number(
    (await query<{ count: string }>(`SELECT count(*) AS count FROM ${table} WHERE tenant_id = $1`, [shop.tenantId]))[0]!
      .count,
  );
const pick = async (page: Page, name: string): Promise<void> => {
  await page.getByRole("combobox", { name: "Знайти товар і додати" }).fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).click();
};
const supplier = (shop: Shop, name = "Гончарня") =>
  shop.call<{ id: string }>("POST", "/api/suppliers", {
    name,
    contactName: "",
    phone: "",
    email: "",
    address: "",
    currency: "UAH",
    notes: "",
  });

/** Сервер виконує операцію, але ні відповідь, ні перша перевірка до телефона не доходять. Потім сторінку перезавантажують. */
async function loseReply(page: Page, url: string, press: () => Promise<void>, message: string): Promise<void> {
  let checks = 0;
  await page.route(url, async (route) => {
    await route.fetch();
    await route.abort("connectionreset");
  });
  await page.route("**/api/operations/*", async (route) => {
    await route.abort("connectionreset");
    checks++;
  });
  await press();
  await expect(page.getByText(message)).toBeVisible();
  await expect.poll(() => checks).toBe(1);
  await page.unroute(url);
  await page.unroute("**/api/operations/*");
  await page.reload();
}

/** Замовлена закупівля на десять одиниць, яку ще не отримали. */
async function orderedPurchase(shop: Shop, variantId: string): Promise<string> {
  const { id: supplierId } = await supplier(shop);
  const { id } = await shop.call<{ id: string }>("POST", "/api/purchases", {
    supplierId,
    warehouseId: shop.warehouseId,
    orderDate: today(),
    expectedDate: "",
    currency: "UAH",
    exchangeRate: "1",
    allocationMethod: "BY_VALUE",
    comment: "",
    items: [{ variantId, quantity: "10", unitPrice: "60" }],
    costs: [],
    place: true,
  });
  return id;
}

async function halfPurchase(page: Page, shop: Shop): Promise<void> {
  await shop.product({ name: "Глечик", quantity: "0", cost: "60" });
  await supplier(shop);
  await open(page, "/purchases/new");
  await page.getByLabel("Постачальник").selectOption({ label: "Гончарня" });
  await pick(page, "Глечик");
  await page.getByRole("textbox", { name: "Кількість" }).fill("12");
  await page.getByLabel("Ціна одиниці").fill("55,5");
  await page.getByRole("button", { name: "Додати", exact: true }).click();
  await page.getByLabel("Сума", { exact: true }).fill("100");
}

test("наполовину введена закупівля повертається після перезавантаження і зникає з пристрою після збереження", async ({
  page,
  shop,
}) => {
  await halfPurchase(page, shop);
  await page.reload();
  await expect(restored(page)).toBeVisible();
  await expect(page.getByLabel("Постачальник").locator("option:checked")).toHaveText("Гончарня");
  await expect(page.getByText("Глечик")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Кількість" })).toHaveValue("12");
  await expect(page.getByLabel("Ціна одиниці")).toHaveValue("55,5");
  await expect(page.getByLabel("Сума", { exact: true })).toHaveValue("100");
  // 12 × 55,50 + 100
  await expect(page.getByText("766 ₴").first()).toBeVisible();

  await page.getByRole("button", { name: "Почати спочатку" }).click();
  await expect(restored(page)).toBeHidden();
  await expect(page.getByText("Товарів ще немає")).toBeVisible();
  expect(await deviceKeys(page)).toEqual([]);
  await page.getByRole("button", { name: "Повернути" }).click();
  await expect(page.getByRole("textbox", { name: "Кількість" })).toHaveValue("12");

  await page.getByRole("button", { name: "Замовити" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  expect(await count("purchases", shop)).toBe(1);
  expect(await deviceKeys(page)).toEqual([]);
  await open(page, "/purchases/new");
  await expect(page.getByText("Товарів ще немає")).toBeVisible();
  await expect(restored(page)).toBeHidden();
});

test("відповідь про закупівлю загубилася, сторінку перезавантажено: другої закупівлі немає", async ({ page, shop }) => {
  await halfPurchase(page, shop);
  const press = () => page.getByRole("button", { name: "Замовити" }).click();
  await loseReply(page, "**/api/purchases", press, "Невідомо, чи збережено закупівлю");
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  await expect(page.getByText(/Закупівлю З-00001 збережено/)).toBeVisible();
  expect(await count("purchases", shop)).toBe(1);
  expect(await deviceKeys(page)).toEqual([]);
});

test("списання без відповіді сервера не проводиться вдруге після перезавантаження", async ({ page, shop }) => {
  const product = await shop.product({ name: "Склянка", quantity: "5" });
  await open(page, "/stock/operation?type=WRITE_OFF");
  await pick(page, "Склянка");
  await page.getByRole("textbox", { name: "Кількість: Склянка" }).fill("2");
  await page.getByLabel("Причина списання").fill("Розбилася");
  await page.reload();
  await expect(restored(page)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Кількість: Склянка" })).toHaveValue("2");
  await expect(page.getByText("За обліком 5 шт")).toBeVisible();

  const press = () => page.getByRole("button", { name: "Списати", exact: true }).last().click();
  await loseReply(page, "**/api/stock/operations", press, "Невідомо, чи збережено операцію");
  await expect(page).toHaveURL(/\/stock$/);
  await expect(page.getByText(/Товар списано/)).toBeVisible();
  expect(await shop.stock(product)).toBe(3);
  expect(await deviceKeys(page)).toEqual([]);
});

test("порахована поставка не губиться, але стара лічба не діє, якщо частину вже отримали", async ({ page, shop }) => {
  const product = await shop.product({ name: "Глечик", quantity: "0" });
  const id = await orderedPurchase(shop, product.variantId);
  const received = page.getByRole("textbox", { name: "Отримано: Глечик" });
  await open(page, `/purchases/${id}/receive`);
  await received.fill("7");
  await page.reload();
  await expect(restored(page)).toBeVisible();
  await expect(received).toHaveValue("7");

  const [item] = await query<{ id: string }>("SELECT id FROM purchase_items WHERE purchase_id = $1", [id]);
  await shop.call("POST", `/api/purchases/${id}/receive`, {
    warehouseId: shop.warehouseId,
    comment: "",
    items: [{ itemId: item!.id, quantity: "4" }],
  });
  await page.reload();
  await expect(received).toHaveValue("6");
  await expect(restored(page)).toBeHidden();
});

test("часткове отримання без відповіді сервера не збільшує залишок двічі", async ({ page, shop }) => {
  const product = await shop.product({ name: "Глечик", quantity: "0" });
  const id = await orderedPurchase(shop, product.variantId);
  await open(page, `/purchases/${id}/receive`);
  await page.getByRole("textbox", { name: "Отримано: Глечик" }).fill("4");
  const press = () => page.getByRole("button", { name: "Отримати на склад" }).click();
  await loseReply(page, `**/api/purchases/${id}/receive`, press, "Невідомо, чи збережено отримання");
  await expect(page).toHaveURL(new RegExp(`/purchases/${id}$`));
  await expect(page.getByText("Товар на складі, решту очікуємо")).toBeVisible();
  expect(await shop.stock(product)).toBe(4);
  expect(await deviceKeys(page)).toEqual([]);
});

test("картка товару: введене повертається, «Скасувати» і вихід нічого не лишають на пристрої", async ({
  page,
  shop,
}) => {
  await open(page, "/products");
  await open(page, "/products/new");
  await page.getByLabel("Назва").fill("Ваза висока");
  await page.getByRole("button", { name: "Є кілька кольорів, розмірів або моделей" }).click();
  await page.getByLabel("Колір").last().fill("Синя");
  await page.reload();
  await expect(restored(page)).toBeVisible();
  await expect(page.getByLabel("Назва")).toHaveValue("Ваза висока");
  await expect(page.getByLabel("Колір").last()).toHaveValue("Синя");
  await page.getByRole("button", { name: "Скасувати" }).click();
  await expect(page).toHaveURL(/\/products$/);
  expect(await deviceKeys(page)).toEqual([]);

  await open(page, "/products/new");
  await expect(page.getByLabel("Назва")).toHaveValue("");
  await page.getByLabel("Назва").fill("Таця");
  expect(await deviceKeys(page)).toHaveLength(1);
  // Форма попередньої людини на спільному пристрої зникає, щойно ввійшов хтось інший.
  await page.evaluate(() =>
    localStorage.setItem(
      "stockflow:draft:00000000-0000-0000-0000-000000000000:x:product:new",
      JSON.stringify({ savedAt: Date.now(), base: null, value: {} }),
    ),
  );
  await open(page, "/more");
  expect(await deviceKeys(page)).toHaveLength(1);
  await page.getByRole("button", { name: "Вийти" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(await deviceKeys(page)).toEqual([]);
  expect(await count("products", shop)).toBe(0);
});

test("кнопка не тікає з-під пальця, коли під час натискання ховається клавіатура", async ({ page, shop }) => {
  await halfPurchase(page, shop);
  await expect(page.getByLabel("Сума", { exact: true })).toBeFocused();
  const button = page.getByRole("button", { name: "Замовити" });
  await expect(page.locator("html")).toHaveAttribute("data-keyboard", "open");
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(200);
  await page.mouse.up();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
});
