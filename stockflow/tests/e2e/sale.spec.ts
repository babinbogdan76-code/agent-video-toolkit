import type { Page, Route } from "@playwright/test";
import { expect, open, refreshed, test } from "./support/fixtures";
import { addToCart, confirmButton, openCheckout, productSearch, receipt } from "./support/sale";
import type { Shop } from "./support/shop";

const SALES = "**/api/sales";

async function cartWith(page: Page, shop: Shop, options: Parameters<Shop["product"]>[0] = {}) {
  const product = await shop.product(options);
  await open(page, "/sale");
  await addToCart(page, product.name);
  await openCheckout(page);
  return product;
}
const unconfirmed = (page: Page) => page.getByRole("dialog").getByText("Невідомо, чи збережено продаж");

test("чек з двох товарів, знижка, змішана оплата, решта та підсумок", async ({ page, shop }) => {
  const cup = await shop.product({
    name: "Чашка біла",
    price: "150",
    cost: "60",
    quantity: "10",
    barcode: "4820000000017",
  });
  const plate = await shop.product({ name: "Тарілка глибока", price: "99,50", cost: "40", quantity: "5" });
  await open(page, "/sale");
  await addToCart(page, "Чашка біла");
  // Ручний сканер друкує код і натискає Enter.
  await productSearch(page).fill("4820000000017");
  await productSearch(page).press("Enter");
  await expect(productSearch(page)).toHaveValue("");
  await addToCart(page, "Тарілка");
  await openCheckout(page);
  await page.getByRole("button", { name: "Знижка на чек" }).click();
  await page.getByLabel("Знижка на весь чек").fill("10");
  // 2 × 150 + 99,50 = 399,50; мінус 10% = 359,55
  await page.getByRole("radio", { name: "Змішана" }).click();
  await page.getByLabel("Готівкою").fill("400");
  await expect(confirmButton(page)).toBeDisabled();
  await page.getByLabel("Готівкою").fill("100");
  await confirmButton(page).click();
  await expect(receipt(page).getByText("359,55 ₴").first()).toBeVisible();
  await expect(receipt(page).getByText("259,55 ₴")).toBeVisible();
  // Прибуток: 359,55 мінус собівартість 160
  await expect(receipt(page).getByText("199,55 ₴")).toBeVisible();
  expect([await shop.stock(cup), await shop.stock(plate)]).toEqual([8, 4]);

  await page.getByRole("button", { name: "Новий продаж" }).click();
  await expect(page.getByRole("button", { name: "До оплати" })).toBeHidden();
});

test("готівка з рештою", async ({ page, shop }) => {
  await cartWith(page, shop, { price: "365" });
  await page.getByLabel("Отримано готівкою").fill("300");
  await expect(page.getByText("Не вистачає 65 ₴")).toBeVisible();
  await expect(confirmButton(page)).toBeDisabled();
  await page.getByLabel("Отримано готівкою").fill("500");
  await confirmButton(page).click();
  await expect(receipt(page).getByText("135 ₴")).toBeVisible();
});

test("чек закрито разом із полем, у якому писали: меню й кнопка «До оплати» повертаються", async ({ page, shop }) => {
  await cartWith(page, shop);
  await page.getByLabel("Отримано готівкою").focus();
  await expect(page.locator("html")).toHaveAttribute("data-keyboard", "open");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "До оплати" })).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("link", { name: "Склад" })).toBeVisible();
});

test("подвійне натискання проводить один продаж", async ({ page, shop }) => {
  const product = await cartWith(page, shop);
  await confirmButton(page).dblclick();
  await expect(receipt(page)).toBeVisible();
  expect(await shop.salesCount()).toBe(1);
  expect(await shop.stock(product)).toBe(9);
});

test("відповідь загубилася після запису: застосунок сам дізнається, що продаж уже є", async ({ page, shop }) => {
  const product = await cartWith(page, shop);
  let lost = 0;
  await page.route(SALES, async (route: Route) => {
    lost++;
    await route.fetch(); // сервер отримав запит і провів продаж
    await route.abort("connectionreset"); // а відповідь до телефона не дійшла
  });
  await confirmButton(page).click();
  await expect(receipt(page)).toBeVisible();
  expect(lost).toBe(1);
  expect(await shop.salesCount()).toBe(1);
  expect(await shop.stock(product)).toBe(9);
});

test("запит не дійшов до сервера: продаж проводиться лише після згоди повторити", async ({ page, shop }) => {
  const product = await cartWith(page, shop);
  await page.route(SALES, (route) => route.abort("connectionreset"));
  await confirmButton(page).click();
  await expect(unconfirmed(page)).toBeVisible();
  await expect(receipt(page)).toBeHidden();
  expect(await shop.salesCount()).toBe(0);

  await page.unroute(SALES);
  await page.getByRole("dialog").getByRole("button", { name: "Перевірити й повторити" }).click();
  await expect(receipt(page)).toBeVisible();
  expect(await shop.salesCount()).toBe(1);
  expect(await shop.stock(product)).toBe(9);
});

test("сторінку перезавантажили, не дочекавшись відповіді: другого продажу немає", async ({ page, shop }) => {
  const product = await cartWith(page, shop);
  const operations = "**/api/operations/*";
  await page.route(SALES, async (route) => {
    await route.fetch();
    await route.abort("connectionreset");
  });
  let checks = 0;
  await page.route(operations, async (route) => {
    await route.abort("connectionreset");
    checks++;
  });
  await confirmButton(page).click();
  await expect(unconfirmed(page)).toBeVisible();
  // Перша перевірка теж має загубитися: інакше чек з'явиться ще до перезавантаження.
  await expect.poll(() => checks).toBe(1);

  await page.unroute(SALES);
  await page.unroute(operations);
  await page.reload();
  await expect(receipt(page)).toBeVisible();
  expect(await shop.salesCount()).toBe(1);
  expect(await shop.stock(product)).toBe(9);
});

test("«Не повторювати» остаточно скасовує операцію, навіть якщо запізнілий запит дійде пізніше", async ({
  page,
  shop,
}) => {
  const product = await cartWith(page, shop);
  let late: { body: unknown; key: string } | null = null;
  await page.route(SALES, async (route) => {
    late = { body: route.request().postDataJSON() as unknown, key: route.request().headers()["idempotency-key"]! };
    await route.abort("connectionreset");
  });
  await confirmButton(page).click();
  await expect(unconfirmed(page)).toBeVisible();
  await page.unroute(SALES);
  await page.getByRole("dialog").getByRole("button", { name: "Не повторювати" }).click();
  await expect(page.getByText("Операцію не виконано")).toBeVisible();
  await expect(unconfirmed(page)).toBeHidden();

  const response = await shop.send("POST", "/api/sales", late!.body, late!.key);
  expect(response.ok(), "сервер відхиляє скасовану операцію").toBe(false);
  expect(await shop.salesCount()).toBe(0);

  await confirmButton(page).click();
  await expect(receipt(page)).toBeVisible();
  expect(await shop.stock(product)).toBe(9);
});

test("без інтернету продаж не проводиться, а чек лишається на пристрої", async ({ page, context, shop }) => {
  await cartWith(page, shop, { name: "Лампа настільна" });
  await context.setOffline(true);
  await expect(page.getByText("Немає інтернету. Дані на екрані можуть бути застарілими")).toBeVisible();
  await expect(confirmButton(page)).toBeDisabled();
  // Зі зв'язком застосунок сам оновлює сторінку. Перезавантаження посеред цього Safari вважає перерваним.
  const updated = refreshed(page, "/sale");
  await context.setOffline(false);
  await expect(page.getByText("З'єднання відновлено")).toBeVisible();
  await updated;
  await page.reload();
  await expect(page.getByText("1 позиція").first()).toBeVisible();
  await openCheckout(page);
  await confirmButton(page).click();
  await expect(receipt(page)).toBeVisible();
  expect(await shop.salesCount()).toBe(1);
});

test("браузер помиляється, що мережі немає: сервер відповідає, тому продаж працює", async ({ page, shop }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "onLine", { get: () => false }));
  await cartWith(page, shop);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByText("З'єднання відновлено")).toBeVisible();
  await confirmButton(page).click();
  await expect(receipt(page)).toBeVisible();
  expect(await shop.salesCount()).toBe(1);
});

test("зв'язок зник одразу після продажу: підсумок із рештою лишається на екрані", async ({ page, context, shop }) => {
  await cartWith(page, shop);
  await page.getByLabel("Отримано готівкою").fill("200");
  const change = receipt(page).getByText(/Решта\s*50\s₴/);
  await page.route(SALES, async (route) => {
    const response = await route.fetch();
    await context.setOffline(true);
    await route.fulfill({ response });
  });
  await confirmButton(page).click();
  await expect(change).toBeVisible();
  await expect(page.getByText("Немає інтернету. Дані на екрані можуть бути застарілими")).toBeAttached();
  const updated = refreshed(page, "/sale");
  await context.setOffline(false);
  await updated;
  await expect(change).toBeVisible();
  // Підсумок, який щойно з'явився, не закривається: людина ще не встигла його побачити.
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Новий продаж" }).click();
  await expect(receipt(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "До оплати" }), "чек порожній").toBeHidden();
  expect(await shop.salesCount()).toBe(1);
});

test("ціна змінилася, поки чек відкритий: застосунок показує нову суму і чекає на підтвердження", async ({
  page,
  shop,
}) => {
  const product = await cartWith(page, shop, { price: "100" });
  await shop.call("POST", "/api/products/bulk", { action: "price", ids: [product.id], percent: "50" });
  await confirmButton(page).click();
  await expect(page.getByRole("dialog").getByText("Продаж не проведено")).toBeVisible();
  await expect(page.getByRole("dialog").getByText("150 ₴").first()).toBeVisible();
  expect(await shop.salesCount()).toBe(0);
  await confirmButton(page).click();
  await expect(receipt(page).getByText("150 ₴").first()).toBeVisible();
});

test("товар розкупили на іншому пристрої: продаж не проводиться, залишок не стає від'ємним", async ({ page, shop }) => {
  const product = await cartWith(page, shop, { name: "Останній плед", quantity: "1" });
  expect((await shop.sell(product)).ok()).toBe(true);
  await confirmButton(page).click();
  await expect(page.getByRole("dialog").getByText("Продаж не проведено")).toBeVisible();
  await expect(
    page
      .getByRole("dialog")
      .getByText(/Останній плед/)
      .first(),
  ).toBeVisible();
  expect(await shop.stock(product)).toBe(0);
  expect(await shop.salesCount()).toBe(1);
});

test("дві каси одночасно продають останню одиницю: проходить рівно один продаж", async ({ shop }) => {
  const product = await shop.product({ quantity: "1" });
  const { client } = await shop.employee("MANAGER");
  const responses = await Promise.all([
    shop.sell(product),
    shop.sell(product, "1", undefined, undefined, client),
    shop.sell(product),
    shop.sell(product, "1", undefined, undefined, client),
  ]);
  expect(responses.map((response) => response.status()).sort()).toEqual([200, 409, 409, 409]);
  expect(await shop.stock(product)).toBe(0);
});

test("той самий ключ операції з кількох запитів одночасно створює один продаж", async ({ shop }) => {
  const product = await shop.product();
  const key = crypto.randomUUID();
  const responses = await Promise.all(Array.from({ length: 5 }, () => shop.sell(product, "2", "300", key)));
  const ids = new Set(
    await Promise.all(
      responses
        .filter((response) => response.ok())
        .map(async (response) => ((await response.json()) as { id: string }).id),
    ),
  );
  expect(ids.size).toBe(1);
  expect(await shop.salesCount()).toBe(1);
  expect(await shop.stock(product)).toBe(8);
});

test("сеанс закінчився посеред продажу: після входу чек на місці", async ({ page, shop, context }) => {
  await cartWith(page, shop, { name: "Ваза синя" });
  await context.clearCookies({ name: "stockflow.session_token" });
  await confirmButton(page).click();
  await expect(page.getByText("Сеанс завершено. Увійдіть знову.")).toBeVisible();
  await page.getByRole("button", { name: "Увійти" }).click();
  await page.getByLabel("Email").fill(shop.email);
  await page.getByLabel("Пароль", { exact: true }).fill("довга-фраза-для-входу-42");
  await page.getByRole("button", { name: "Увійти" }).click();
  await expect(page).toHaveURL("/sale");
  await expect(page.getByText("1 позиція").first()).toBeVisible();
  expect(await shop.salesCount()).toBe(0);
});
