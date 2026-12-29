import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { expect, guest, open, test } from "./support/fixtures";
import { BASE_URL, DATABASE_URL } from "./support/server";
import { Client, PASSWORD, Shop, query } from "./support/shop";

guest("реєстрація створює облік і відкриває перші кроки", async ({ page }) => {
  const email = `new-${Date.now()}@example.test`;
  await open(page, "/register");
  await page.getByRole("button", { name: "Створити облік" }).click();
  await expect(page.getByText("Вкажіть", { exact: false }).first()).toBeVisible();

  await page.getByLabel("Ваше ім'я").fill("Марія Новенька");
  await page.getByLabel("Назва бізнесу").fill("Перша крамниця");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill("коротко");
  await page.getByRole("button", { name: "Створити облік" }).click();
  await expect(page.getByText("Щонайменше 10 символів").first()).toBeVisible();

  await page.getByLabel("Пароль", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Створити облік" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByText("Перші кроки")).toBeVisible();

  const [user] = await query<{ password: string }>(
    "SELECT a.password FROM accounts a JOIN users u ON u.id = a.user_id WHERE u.email = $1",
    [email],
  );
  expect(user!.password, "пароль зберігається лише як хеш").not.toContain(PASSWORD);
});

const SCRIPTS = /\/_next\/static\/chunks\/.*\.js/;

async function fillLogin(page: Page, email: string): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Увійти" }).click();
}

guest(
  "«Увійти» натиснуто раніше, ніж завантажилися скрипти: пароля немає в адресі, а вхід відбувається сам",
  async ({ page }) => {
    const shop = await Shop.create();
    const addresses: string[] = [];
    page.on("request", (request) => addresses.push(decodeURIComponent(request.url())));
    let arrive = (): void => undefined;
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    await page.route(SCRIPTS, async (route) => {
      await arrived;
      await route.continue();
    });
    await page.goto("/login?next=/products", { waitUntil: "domcontentloaded" });
    await fillLogin(page, shop.email);
    await expect(page.getByLabel("Email")).toHaveValue(shop.email);
    arrive();
    await expect(page).toHaveURL("/products");
    expect(addresses.filter((address) => address.includes(PASSWORD))).toEqual([]);
  },
);

guest("скрипти загубилися в мережі: сторінка довантажує їх сама", async ({ browser }) => {
  const shop = await Shop.create();
  const page = await browser.newPage();
  const lost = new Set<string>();
  await page.route(SCRIPTS, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (lost.has(pathname)) return route.continue();
    lost.add(pathname);
    return route.abort();
  });
  let opened = 0;
  page.on("request", (request) => (opened += Number(request.isNavigationRequest())));
  await page.goto("/login?next=/products");
  await expect(page.locator("html[data-started]")).toBeAttached();
  expect(lost.size).toBeGreaterThan(5);
  expect(opened, "сторінку не довелося оновлювати").toBe(1);
  await expect(page.getByText("StockFlow не запустився")).toBeHidden();
  await fillLogin(page, shop.email);
  await expect(page).toHaveURL("/products");
  await page.close();
});

guest("скрипти не дійшли зовсім або вимкнені: сторінка каже, що робити, і не видає пароль", async ({ browser }) => {
  const broken = await browser.newPage();
  await broken.route(SCRIPTS, (route) => route.abort());
  await broken.goto("/login");
  const problem = broken.getByText("StockFlow не запустився");
  await expect(problem).toBeVisible();
  await broken.unroute(SCRIPTS);
  await broken.getByRole("link", { name: "Оновити сторінку" }).click();
  await expect(broken.locator("html[data-started]")).toBeAttached();
  await expect(problem).toBeHidden();
  await broken.close();

  const plain = await browser.newPage({ javaScriptEnabled: false });
  await plain.goto("/login");
  await fillLogin(plain, "someone@example.test");
  await plain.waitForLoadState();
  await expect(plain.getByLabel("Email")).toHaveValue("");
  expect(plain.url()).toBe(`${BASE_URL}/login`);
  await plain.close();
});

guest(
  "вхід: чужий пароль відхиляється, правильний повертає на потрібну сторінку, вихід закриває доступ",
  async ({ page, context }) => {
    const shop = await Shop.create();
    await page.goto("/stock?filter=low");
    await expect(page).toHaveURL(/\/login\?next=/);
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Email").fill(shop.email);
    await page.getByLabel("Пароль", { exact: true }).fill("не-той-пароль-зовсім");
    await page.getByRole("button", { name: "Увійти" }).click();
    await expect(page.getByText("Неправильна адреса пошти або пароль.")).toBeVisible();

    await page.getByLabel("Пароль", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Увійти" }).click();
    await expect(page).toHaveURL(/\/stock\?filter=low/);

    const cookie = (await context.cookies()).find(({ name }) => name.endsWith("session_token"));
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });

    await page.evaluate(() => localStorage.setItem("stockflow:cart:test", "{}"));
    await open(page, "/more");
    await page.getByRole("button", { name: "Вийти" }).click();
    await expect(page).toHaveURL(/\/login/);
    expect(
      await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("stockflow:"))),
      "чернетки на пристрої стерто",
    ).toEqual([]);
    await open(page, "/products");
    await expect(page).toHaveURL(/\/login/);
  },
);

guest("після входу не можна потрапити на чужий сайт через параметр next", async ({ page }) => {
  const shop = await Shop.create();
  await open(page, "/login?next=https%3A%2F%2Fevil.example%2F");
  await page.getByLabel("Email").fill(shop.email);
  await page.getByLabel("Пароль", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Увійти" }).click();
  await expect(page).toHaveURL("/");
});

guest("підбір пароля блокується, але не розкриває, чи є такий користувач", async () => {
  const shop = await Shop.create();
  const attacker = await Client.open();
  const messages = new Set<string>();
  let blocked = 0;
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await attacker.send("POST", "/api/auth/login", {
      email: shop.email,
      password: `спроба-номер-${attempt}`,
    });
    if (response.status() === 429) blocked++;
    else messages.add(((await response.json()) as { error: { message: string } }).error.message);
  }
  expect(blocked).toBeGreaterThan(0);
  const unknown = await attacker.send("POST", "/api/auth/login", {
    email: "nobody@example.test",
    password: "спроба-невідомого",
  });
  messages.add(((await unknown.json()) as { error: { message: string } }).error.message);
  expect([...messages]).toEqual(["Неправильна адреса пошти або пароль."]);
});

test("зміна пароля завершує інші сеанси", async ({ page, shop }) => {
  const other = await Client.login(shop.email);
  await open(page, "/settings/profile");
  await page.getByLabel("Поточний пароль").fill("неправильний-пароль");
  await page.getByLabel("Новий пароль").fill("нова-довга-фраза-77");
  await page.getByRole("button", { name: "Змінити пароль" }).click();
  await expect(page.getByText(/неправильн/i).first()).toBeVisible();

  await page.getByLabel("Поточний пароль").fill(PASSWORD);
  await page.getByRole("button", { name: "Змінити пароль" }).click();
  await expect(page.getByText("Пароль змінено, інші сеанси завершено")).toBeVisible();
  expect((await other.send("GET", "/api/notifications/summary")).status()).toBe(401);
  await open(page, "/products");
  await expect(page, "поточний пристрій лишається в системі").toHaveURL("/products");
  await Client.login(shop.email, "нова-довга-фраза-77");
});

test("власник без пошти відновлює доступ командою на сервері", async ({ shop, browser }) => {
  const [owner] = await query<{ email: string }>(
    "SELECT u.email FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.tenant_id = $1",
    [shop.tenantId],
  );
  const output = execFileSync(process.execPath, ["scripts/reset-link.ts", owner!.email], {
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL, APP_URL: BASE_URL },
  });
  const link = /http\S+/.exec(output)![0];
  const context = await browser.newContext({ storageState: undefined, extraHTTPHeaders: { "x-real-ip": "10.9.9.8" } });
  const page = await context.newPage();
  await open(page, link);
  await page.getByLabel("Новий пароль").fill("новий-пароль-власника-7");
  await page.getByRole("button", { name: /Зберегти/ }).click();
  await expect(page.getByText("Пароль змінено")).toBeVisible();
  await Client.login(owner!.email, "новий-пароль-власника-7");
  expect((await shop.send("GET", "/api/notifications/summary")).status(), "попередні сеанси завершено").toBe(401);
  await context.close();
});

test("власник відновлює пароль працівнику посиланням, яке діє один раз", async ({ shop, browser }) => {
  const { email, memberId, client } = await shop.employee("MANAGER");
  const { url } = await shop.call<{ url: string }>("POST", `/api/users/${memberId}/reset-link`);
  const context = await browser.newContext({ storageState: undefined, extraHTTPHeaders: { "x-real-ip": "10.9.9.9" } });
  const page = await context.newPage();
  await open(page, url);
  await page.getByLabel("Новий пароль").fill("відновлений-пароль-5");
  await page.getByRole("button", { name: /Зберегти/ }).click();
  await expect(page.getByText("Пароль змінено")).toBeVisible();
  await Client.login(email, "відновлений-пароль-5");
  expect((await client.send("GET", "/api/notifications/summary")).status(), "старий сеанс завершено").toBe(401);

  const second = await Client.open();
  const token = new URL(url).searchParams.get("token");
  expect((await second.send("POST", "/api/auth/reset-password", { token, password: "ще-один-пароль-55" })).ok()).toBe(
    false,
  );
  await context.close();
});
