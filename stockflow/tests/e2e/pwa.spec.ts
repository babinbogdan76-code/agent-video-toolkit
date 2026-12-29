import type { Page, Request } from "@playwright/test";
import { cachedUrls, expect, guest, open, test } from "./support/fixtures";
import { addToCart, confirmButton, openCheckout, receipt } from "./support/sale";

guest("маніфест, іконки та мітки для встановлення на iPhone", async ({ page, request }) => {
  await open(page, "/login");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = (await (await request.get(href!)).json()) as {
    name: string;
    display: string;
    start_url: string;
    lang: string;
    icons: { src: string; sizes: string; purpose: string }[];
  };
  expect(manifest).toMatchObject({ name: "StockFlow", display: "standalone", start_url: "/", lang: "uk" });
  expect(manifest.icons.some(({ purpose }) => purpose === "maskable")).toBe(true);
  for (const { src, sizes } of manifest.icons) {
    const icon = await request.get(src);
    expect(icon.headers()["content-type"], src).toBe("image/png");
    const data = await icon.body();
    expect(`${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`, src).toBe(sizes);
  }
  const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  expect((await request.get(apple!)).ok()).toBe(true);
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "StockFlow");
  await expect(
    page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').first(),
  ).toHaveAttribute("content", "yes");
});

test("офлайн видно лише сторінку «Немає інтернету», а в кеші немає приватних даних", async ({
  page,
  context,
  shop,
}) => {
  const product = await shop.product({ name: "Секретний товар" });
  await open(page, "/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise((resolve) =>
        navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }),
      );
  });
  for (const path of ["/products", `/products/${product.id}`, "/finance", "/sale", "/reports"]) await open(page, path);

  const urls = await cachedUrls(context);
  expect(urls.length).toBeGreaterThan(3);
  expect(
    urls.filter((url) => !/^\/(_next\/static|icons)\/|^\/offline\.html$/.test(url)),
    "у кеші лише статичні файли",
  ).toEqual([]);
  const leaked = await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys())
        if ((await (await cache.match(request))!.text()).includes("Секретний товар")) return request.url;
    }
    return null;
  });
  expect(leaked).toBeNull();

  await context.setOffline(true);
  await page.goto("/finance").catch(() => null);
  await expect(page.getByRole("heading", { name: "Немає інтернету" })).toBeVisible();
  // Щойно з'явився інтернет, сторінка відкривається сама.
  await context.setOffline(false);
  await expect(page.getByRole("heading", { name: "Фінанси" })).toBeVisible();
});

test("зв'язок повернувся: сторінка сама показує те, що тим часом змінили на іншому пристрої", async ({
  page,
  context,
  shop,
}) => {
  const product = await shop.product({ name: "Кава мелена", quantity: "10" });
  await open(page, "/products");
  const row = page.locator("main li", { hasText: "Кава мелена" });
  await expect(row).toContainText(/10\sшт\./);
  await context.setOffline(true);
  const warning = page.getByText("Дані на екрані можуть бути застарілими");
  await expect(warning).toBeVisible();
  await shop.sell(product, "3");
  await context.setOffline(false);
  await expect(row).toContainText(/7\sшт\./);
  await expect(warning).toBeHidden();
});

test("застосунок був згорнутий: після повернення числа на екрані свіжі", async ({ page, shop }) => {
  const product = await shop.product({ name: "Кава мелена", quantity: "10" });
  await page.clock.install();
  await open(page, "/products");
  const row = page.locator("main li", { hasText: "Кава мелена" });
  await expect(row).toContainText(/10\sшт\./);
  await shop.sell(product, "3");
  await page.clock.fastForward("02:00:00");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(row).toContainText(/7\sшт\./);
});

test("сторінка просто відкрита на екрані: оновлюється сама, але не під пальцем", async ({ page, shop }) => {
  const product = await shop.product({ name: "Кава мелена", quantity: "10" });
  await page.clock.install();
  await open(page, "/products");
  const row = page.locator("main li", { hasText: "Кава мелена" });
  await shop.sell(product, "3");
  let refreshes = 0;
  page.on("request", (request) => void (refreshes += Number(request.headers()["rsc"] === "1")));
  await page.clock.fastForward("04:30");
  await page.mouse.click(5, 5);
  await page.clock.fastForward("04:30");
  await expect(row).toContainText(/10\sшт\./);
  expect(refreshes, "людина щойно торкалася сторінки").toBe(0);
  await page.clock.fastForward("02:00");
  await expect(row).toContainText(/7\sшт\./);
});

/** Розгорнули нову версію: сервер називає її у відповідях, а сторінка на екрані ще стара. */
async function deploy(page: Page): Promise<void> {
  await page.route("**/api/health", (route) => route.fulfill({ json: { status: "ok", version: "next" } }));
  await page.route(
    (url) => url.searchParams.has("_rsc"),
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), "x-nextjs-deployment-id": "next" } });
    },
  );
}
const isDocument = (request: Request): boolean => request.isNavigationRequest();
async function comeBack(page: Page): Promise<void> {
  await page.clock.fastForward("02:00:00");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
}

test("на сервері вже нова версія: після повернення в застосунок вона завантажується сама", async ({ page, shop }) => {
  await shop.product({ name: "Кава мелена" });
  await page.clock.install();
  await open(page, "/products");
  await deploy(page);
  const reloaded = page.waitForEvent("request", isDocument);
  await comeBack(page);
  expect(new URL((await reloaded).url()).pathname).toBe("/products");
  await expect(page.locator("main li", { hasText: "Кава мелена" })).toBeVisible();
});

test("нова версія чекає, доки людина закінчить із незбереженою формою", async ({ page, context, shop }) => {
  void shop;
  await page.clock.install();
  await open(page, "/expenses?add=1");
  const amount = page.getByRole("dialog").getByRole("textbox", { name: "Сума" });
  await amount.fill("350");
  await deploy(page);
  const documents: string[] = [];
  page.on("request", (request) => void (isDocument(request) && documents.push(request.url())));

  // Під час розгортання зв'язок на мить зникає. Потім людина ще й повертається в застосунок.
  await context.setOffline(true);
  await expect(page.getByText("Дані на екрані можуть бути застарілими")).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText("З'єднання відновлено")).toBeVisible();
  const checked = page.waitForResponse("**/api/health");
  await comeBack(page);
  await checked;
  await page.waitForTimeout(500);
  expect(documents).toEqual([]);
  await expect(amount).toHaveValue("350");

  // Перехід на іншу сторінку вже відкриває нову версію.
  await page.getByRole("dialog").getByRole("button", { name: "Закрити" }).click();
  const reloaded = page.waitForEvent("request", isDocument);
  await page.getByRole("link", { name: "Товари", exact: true }).click();
  expect(new URL((await reloaded).url()).pathname).toBe("/products");
});

test("каса відкрита цілий день: нову версію вона отримує між двома продажами", async ({ page, shop }) => {
  await shop.product({ name: "Кава мелена" });
  await page.clock.install();
  await open(page, "/sale");
  await deploy(page);
  await addToCart(page, "Кава мелена");
  await openCheckout(page);
  await confirmButton(page).click();
  await expect(receipt(page)).toBeVisible();
  await page.waitForTimeout(800);
  await receipt(page).getByRole("button", { name: "Новий продаж" }).click();
  await expect(receipt(page)).toBeHidden();
  const reloaded = page.waitForEvent("request", isDocument);
  await comeBack(page);
  expect(new URL((await reloaded).url()).pathname).toBe("/sale");
});

test("посилання-запрошення показують один раз: нова версія чекає, доки його закриють", async ({ page, shop }) => {
  const email = `seller-${shop.tenantId}@example.test`;
  await open(page, "/settings/users");
  await deploy(page);
  await page.getByRole("button", { name: "Запросити працівника" }).click();
  await page.getByRole("dialog").getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Запросити", exact: true }).click();
  const link = page.getByLabel("Посилання-запрошення");
  await expect(link).toBeVisible();
  await page.waitForTimeout(1_000);
  await expect(link).toBeVisible();
  const reloaded = page.waitForEvent("request", isDocument);
  await page.getByRole("dialog").getByRole("button", { name: "Закрити" }).click();
  await reloaded;
  await expect(page.locator("main").getByText(email).filter({ visible: true }).first()).toBeVisible();
});

test("після виходу назад у застосунок не повернутися навіть кнопкою «Назад»", async ({ page, shop }) => {
  await shop.product({ name: "Секретний товар" });
  await open(page, "/products");
  await open(page, "/more");
  await page.getByRole("button", { name: "Вийти" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goBack();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Секретний товар")).toBeHidden();
});
