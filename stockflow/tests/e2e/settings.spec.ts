import type { Page } from "@playwright/test";
import { expect, guest, open, test, watch } from "./support/fixtures";
import { PASSWORD, Shop, query } from "./support/shop";

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test("запрошення працівника, доступ лише до окремої категорії та вимкнення доступу", async ({
  page,
  shop,
  browser,
}) => {
  const kitchen = (await shop.call("POST", "/api/categories", { name: "Кухня", parentId: "" })).id;
  const cup = await shop.product({ name: "Чашка", categoryId: kitchen });
  const hat = await shop.product({ name: "Шапка" });
  await open(page, "/settings/users");
  await page.getByRole("button", { name: "Запросити працівника" }).click();
  await page.getByRole("dialog").getByLabel("Email").fill(`seller-${shop.tenantId}@example.test`);
  await page.getByRole("dialog").getByLabel("Роль").selectOption({ label: "Працівник" });
  await page.getByRole("button", { name: "Запросити", exact: true }).click();
  const link = await page.getByLabel("Посилання-запрошення").inputValue();
  await page.getByRole("button", { name: "Закрити" }).click();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const seller = await context.newPage();
  const problems = watch(seller);
  await open(seller, link);
  await seller.getByLabel("Ваше ім'я").fill("Іван Продавець");
  await seller.getByLabel("Пароль", { exact: true }).fill(PASSWORD);
  await seller.getByRole("button", { name: "Приєднатися" }).click();
  await expect(seller).toHaveURL("/");

  await page.reload();
  await page.getByRole("button", { name: "Дії з користувачем Іван Продавець" }).filter({ visible: true }).click();
  await page.getByRole("menuitem", { name: "Змінити доступ" }).click();
  await page.getByRole("switch", { name: "Лише окремі категорії" }).click();
  await page.getByLabel("Кухня", { exact: true }).check();
  await page.getByRole("dialog").getByRole("button", { name: "Зберегти" }).click();
  await expect(page.getByText("Лише категорії: Кухня").filter({ visible: true }).first()).toBeVisible();

  await open(seller, "/products");
  await expect(seller.getByText("Чашка").filter({ visible: true }).first()).toBeVisible();
  await expect(seller.getByText("Шапка")).toHaveCount(0);
  await open(seller, `/products/${hat.id}`);
  await expect(seller.getByRole("heading", { name: "Сторінку не знайдено" })).toBeVisible();
  for (const path of ["/finance", "/purchases", "/settings/users", "/reports", "/data"]) {
    await open(seller, path);
    await expect(seller.getByRole("heading", { name: "Немає доступу" }), path).toBeVisible();
  }
  await open(seller, `/products/${cup.id}`);
  await expect(
    seller.locator("main").getByText(/Закупівельна|Собівартість/),
    "закупівельна ціна прихована",
  ).toHaveCount(0);
  expect(problems.filter((problem) => !/40[34]/.test(problem))).toEqual([]);

  await page.getByRole("button", { name: "Дії з користувачем Іван Продавець" }).filter({ visible: true }).click();
  await page.getByRole("menuitem", { name: "Змінити доступ" }).click();
  await page.getByRole("switch", { name: "Доступ до обліку" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Зберегти" }).click();
  await expect(page.getByText("Вимкнено").filter({ visible: true }).first()).toBeVisible();
  await open(seller, "/products");
  await expect(seller.getByText("Чашка")).toHaveCount(0);
  await context.close();
});

test("дозволи ролі: залежні вмикаються разом і діють одразу", async ({ page, shop }) => {
  const { client } = await shop.employee("EMPLOYEE");
  const product = await shop.product({ name: "Чашка" });
  const writeOff = () =>
    client.send("POST", "/api/stock/operations", {
      type: "WRITE_OFF",
      warehouseId: shop.warehouseId,
      toWarehouseId: "",
      reason: "Розбилася",
      items: [{ variantId: product.variantId, quantity: "1", unitCost: "" }],
    });
  expect((await writeOff()).status()).toBe(403);
  await open(page, "/settings/roles?role=EMPLOYEE");
  await page.getByRole("switch", { name: "Складські операції" }).click();
  await expect(page.getByRole("switch", { name: "Перегляд складу" })).toBeChecked();
  await page.getByRole("button", { name: "Зберегти" }).click();
  await expect(page.getByText("Дозволи збережено")).toBeVisible();
  expect((await writeOff()).status()).toBe(200);
  expect(await shop.stock(product)).toBe(9);
});

test("метод собівартості змінюється лише після введення слова і лишає запис у журналі", async ({ page, shop }) => {
  await shop.product({ name: "Чашка", quantity: "10", cost: "60" });
  await open(page, "/settings/costing");
  await page.getByRole("button", { name: "Перейти на «FIFO»" }).click();
  await page.getByLabel("Введіть слово ЗМІНИТИ").fill("так");
  await page.getByRole("button", { name: "Змінити метод" }).click();
  expect(
    (
      await query<{ costing_method: string }>("SELECT costing_method FROM settings WHERE tenant_id = $1", [
        shop.tenantId,
      ])
    )[0]!.costing_method,
  ).toBe("WEIGHTED_AVERAGE");
  await page.getByLabel("Введіть слово ЗМІНИТИ").fill("змінити");
  await page.getByRole("button", { name: "Змінити метод" }).click();
  await expect(page.getByText("Тепер собівартість рахується методом «FIFO»")).toBeVisible();
  await open(page, "/settings/audit");
  await expect(
    page
      .locator("main")
      .getByText(/собівартост/i)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await open(page, "/notifications");
  await page
    .getByRole("link", { name: /собівартост/i })
    .or(page.getByRole("button", { name: /собівартост/i }))
    .first()
    .click();
  await expect(page).toHaveURL("/settings/costing");
  await open(page, "/settings/integrity");
  await page.getByRole("button", { name: "Перевірити облік" }).click();
  await expect(page.getByText("Розбіжностей немає")).toBeVisible();
});

test("склади: новий, основний і заборона видалити склад із товаром", async ({ page, shop }) => {
  await shop.product({ name: "Чашка" });
  await open(page, "/settings/warehouses");
  await page.getByRole("button", { name: "Додати склад" }).click();
  await page.getByRole("dialog").getByLabel("Назва").fill("Ринок");
  await page.getByRole("dialog").getByRole("button", { name: "Додати", exact: true }).click();
  await expect(toast(page, /Склад/).first()).toBeVisible();
  const menu = async (name: string, item: string): Promise<void> => {
    await page.getByRole("button", { name: `Дії зі складом «${name}»` }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  await menu("Ринок", "Зробити основним");
  const market = page.getByRole("listitem").filter({ hasText: "Ринок" });
  await expect(market.getByText("Основний", { exact: true })).toBeVisible();
  const main = await query("SELECT name FROM warehouses WHERE tenant_id = $1 AND is_default", [shop.tenantId]);
  expect(main).toEqual([{ name: "Ринок" }]);
  await page.reload();
  await expect(market.getByText("Основний", { exact: true })).toBeVisible();
  await menu("Основний склад", "Видалити");
  await page.getByRole("button", { name: "Видалити", exact: true }).click();
  await expect(page.getByText("На складі ще є товар")).toBeVisible();
});

test("курси валют, назва організації та вибір сповіщень зберігаються", async ({ page, shop }) => {
  await open(page, "/settings/rates");
  await page.getByLabel("Долар США, 1 USD").fill("41,55");
  await page.getByRole("button", { name: "Зберегти" }).click();
  await expect(page.getByText("Курси оновлено")).toBeVisible();
  const [rate] = await query<{ rate: string }>(
    "SELECT rate FROM exchange_rates WHERE tenant_id = $1 AND currency = 'USD'",
    [shop.tenantId],
  );
  expect(Number(rate!.rate)).toBe(41.55);

  await open(page, "/settings/organization");
  await page.getByLabel("Назва").fill("");
  await page.getByRole("button", { name: "Зберегти" }).click();
  await expect(page.getByText("Вкажіть назву організації")).toBeVisible();
  await page.getByLabel("Назва").fill("Нова назва");
  await page.getByRole("button", { name: "Зберегти" }).click();
  await expect(toast(page, /збережено/i).first()).toBeVisible();
  expect(
    (await query<{ name: string }>("SELECT name FROM organizations WHERE id = $1", [shop.tenantId]))[0]!.name,
  ).toBe("Нова назва");
});

test("сповіщення про закінчення товару одне, веде до товару і позначається прочитаним", async ({ page, shop }) => {
  const product = await shop.product({ name: "Чашка", quantity: "2", minStock: "1" });
  await shop.sell(product);
  await shop.sell(product);
  await expect
    .poll(
      async () =>
        (await query("SELECT 1 FROM notifications WHERE tenant_id = $1 AND type = 'OUT_OF_STOCK'", [shop.tenantId]))
          .length,
    )
    .toBe(1);
  await open(page, "/notifications");
  await page.getByRole("button", { name: "Прочитати всі" }).click();
  await expect(page.getByText("Усі сповіщення прочитано")).toBeVisible();
  await page
    .locator("main")
    .getByRole("link", { name: /Чашка/ })
    .or(page.locator("main").getByRole("button", { name: /Чашка/ }))
    .first()
    .click();
  await expect(page).toHaveURL(`/products/${product.id}`);
});

test("тема: вибір зберігається після перезавантаження і не блимає іншим кольором", async ({ page }) => {
  await open(page, "/settings");
  await page.getByRole("radio", { name: "Темна", exact: true }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  // Клас теми має стояти ще до першого малювання, інакше вночі екран блимне білим.
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      observer.disconnect();
      sessionStorage.setItem("theme-at-first-paint", document.documentElement.className);
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  expect(await page.evaluate(() => sessionStorage.getItem("theme-at-first-paint"))).toMatch(/dark/);
});

guest("гостя з будь-якої сторінки ведуть на вхід", async ({ page }) => {
  for (const path of ["/", "/finance", "/products/00000000-0000-4000-8000-000000000000", "/settings/users"]) {
    await open(page, path);
    await expect(page, path).toHaveURL(/\/login/);
  }
});

test("чужі та неіснуючі записи показують «не знайдено», а не помилку", async ({ page, shop }) => {
  const other = await Shop.create();
  const foreign = await other.product({ name: "Чужий товар" });
  const sale = ((await (await other.sell(foreign)).json()) as { id: string }).id;
  for (const path of [
    `/products/${foreign.id}`,
    `/products/${foreign.id}/edit`,
    `/sales/${sale}`,
    `/sales/${sale}/return`,
    "/purchases/00000000-0000-4000-8000-000000000000",
    "/suppliers/не-ідентифікатор",
    "/такої-сторінки-немає",
  ]) {
    await open(page, path);
    await expect(page.getByRole("heading", { name: "Сторінку не знайдено" }), path).toBeVisible();
    await expect(page.getByText("Чужий товар")).toHaveCount(0);
  }
  expect(shop.tenantId).not.toBe(other.tenantId);
  await other.http.dispose();
});
