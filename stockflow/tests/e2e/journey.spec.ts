import { type Page } from "@playwright/test";
import { today } from "../support/dates";
import { expect, open, test } from "./support/fixtures";
import { pickProduct } from "./support/pick";
import { addToCart, confirmButton, openCheckout, receipt } from "./support/sale";
import { query } from "./support/shop";

/** Рядок «назва і значення» на сторінці. */
const fact = (page: Page, label: string) =>
  page.locator("dl > div, li, tr").filter({ hasText: label }).filter({ visible: true }).first();

/**
 * Весь шлях товару: від порожнього обліку до прибутку. Числа пораховано вручну, тому тест ловить
 * помилку в будь-якій ланці: у розподілі доставки, собівартості, поверненні чи звіті.
 */
test("закупівля, отримання частинами, продаж, повернення і прибуток сходяться до копійки", async ({ page, shop }) => {
  await test.step("категорія, постачальник і товар", async () => {
    await open(page, "/products/categories");
    await page.getByRole("button", { name: "Додати категорію" }).first().click();
    await page.getByRole("dialog").getByLabel("Назва").fill("Посуд");
    await page.getByRole("dialog").getByRole("button", { name: "Додати" }).click();
    await expect(page.getByRole("link", { name: /Посуд/ })).toBeVisible();

    await open(page, "/suppliers");
    await page.getByRole("button", { name: "Додати постачальника" }).first().click();
    await page.getByRole("dialog").getByLabel("Назва").fill("Гончарня");
    await page.getByRole("dialog").getByRole("button", { name: "Додати" }).click();
    await expect(page.getByText("Гончарня").filter({ visible: true }).first()).toBeVisible();

    await open(page, "/products?add=1");
    const dialog = page.getByRole("dialog", { name: "Новий товар" });
    await dialog.getByLabel("Назва").fill("Глечик");
    await dialog.getByRole("textbox", { name: "Ціна продажу" }).fill("150");
    await dialog.getByRole("button", { name: "Додати", exact: true }).click();
    await expect(page.getByText("Глечик").filter({ visible: true }).first()).toBeVisible();
  });
  const [variant] = await query<{ id: string }>("SELECT id FROM product_variants WHERE tenant_id = $1", [
    shop.tenantId,
  ]);
  const stock = async (): Promise<number> => shop.stock({ id: "", variantId: variant!.id, name: "", price: "" });

  await test.step("закупівля: 10 шт. по 60 ₴ і доставка 100 ₴", async () => {
    await open(page, "/purchases/new");
    await page.getByLabel("Постачальник").selectOption({ label: "Гончарня" });
    await pickProduct(page, "глечик");
    await page.getByLabel("Кількість").fill("10");
    await page.getByLabel("Ціна одиниці").fill("60");
    await page.getByRole("button", { name: "Додати", exact: true }).click();
    await page.getByLabel("Сума", { exact: true }).fill("100");
    await expect(fact(page, "До сплати")).toContainText("700 ₴");
    await page.getByRole("button", { name: "Замовити" }).click();
    await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
    await expect(page.getByText("Очікується").first()).toBeVisible();
    expect(await stock(), "залишок не змінюється до отримання").toBe(0);
  });

  await test.step("отримання двома частинами", async () => {
    await page.getByRole("link", { name: "Отримати" }).click();
    await page.getByRole("textbox", { name: "Отримано: Глечик" }).fill("4");
    await page.getByRole("button", { name: "Отримати на склад" }).click();
    await expect(page.getByText("Частково отримано").first()).toBeVisible();
    expect(await stock()).toBe(4);
    await page.getByRole("link", { name: "Отримати" }).click();
    await page.getByRole("button", { name: "Отримати на склад" }).click();
    await expect(page.getByText("Увесь товар на складі")).toBeVisible();
    expect(await stock()).toBe(10);
  });

  await test.step("оплата постачальнику частиною: решта лишається боргом", async () => {
    await page
      .getByRole("button", { name: /Оплат|Внести/ })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Сума").fill("500");
    await dialog.getByRole("button", { name: "Зберегти оплату" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("200 ₴").first()).toBeVisible();
  });

  await test.step("продаж 3 шт. зі знижкою 10%", async () => {
    await open(page, "/sale");
    for (let count = 0; count < 3; count++) await addToCart(page, "Глечик");
    await openCheckout(page);
    await page.getByRole("button", { name: "Знижка на чек" }).click();
    await page.getByLabel("Знижка на весь чек").fill("10");
    await page.getByRole("radio", { name: "Безготівка" }).click();
    await confirmButton(page).click();
    await expect(receipt(page).getByText("405 ₴").first()).toBeVisible();
    // Собівартість одиниці 60 + 100 / 10 = 70, прибуток 405 − 3 × 70
    await expect(receipt(page).getByText("195 ₴")).toBeVisible();
    await receipt(page).getByRole("link", { name: "Чек" }).click();
  });

  await test.step("повернення однієї придатної одиниці", async () => {
    await page.getByRole("link", { name: "Повернення" }).click();
    await page.getByRole("textbox", { name: "Кількість до повернення: Глечик" }).fill("1");
    await page.getByRole("button", { name: "Не підійшов" }).click();
    await page.getByRole("button", { name: "Повернути 135 ₴" }).click();
    await expect(page.getByText("проведено на 135 ₴")).toBeVisible();
    expect(await stock()).toBe(8);
  });

  await test.step("звіт: виручка 270, собівартість 140, прибуток 130, після оренди 80", async () => {
    const [rent] = await query<{ id: string }>(
      "SELECT id FROM expense_categories WHERE tenant_id = $1 AND key = 'RENT'",
      [shop.tenantId],
    );
    await shop.call("POST", "/api/expenses", {
      categoryId: rent!.id,
      supplierId: "",
      description: "Оренда",
      amount: "50",
      currency: "UAH",
      exchangeRate: "1",
      expenseDate: today(),
      payment: { method: "CASH", paidAt: today() },
    });
    await open(page, "/");
    await expect(fact(page, "Виручка")).toContainText("270 ₴");
    await expect(fact(page, "Валовий прибуток")).toContainText("130 ₴");
    await expect(fact(page, "Чистий прибуток")).toContainText("80 ₴");

    await open(page, "/finance?period=today");
    await expect(page.getByText("270 ₴").filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText("200 ₴").filter({ visible: true }).first(), "борг постачальнику").toBeVisible();
    await open(page, "/reports?period=today");
    await expect(page.getByText("Глечик").filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText("130 ₴").filter({ visible: true }).first()).toBeVisible();
  });

  await test.step("облік узгоджений, усі дії в журналі", async () => {
    await open(page, "/settings/integrity");
    await page.getByRole("button", { name: "Перевірити облік" }).click();
    await expect(page.getByText("Розбіжностей немає")).toBeVisible();
    await open(page, "/settings/audit");
    for (const text of [/Проведено чек/, /Повернення/, /закупівл/i])
      await expect(page.locator("main").getByText(text).filter({ visible: true }).first()).toBeVisible();
    await open(page, "/stock/movements");
    for (const text of ["Надходження", "Продаж", "Повернення"])
      await expect(page.locator("main").getByText(text).filter({ visible: true }).first()).toBeVisible();
  });
});

const step = (page: Page, title: string | RegExp) => page.getByRole("main").getByRole("link", { name: title });
const go = (page: Page, name: string) =>
  page.getByRole("navigation").getByRole("link", { name, exact: true }).filter({ visible: true }).click();

test("перший день: підказки ведуть від порожнього обліку до першого прибутку, без жодної адреси", async ({ page }) => {
  await open(page, "/");
  await step(page, "Додайте товари").click();
  await expect(page.getByRole("link", { name: "Завантажити з таблиці" })).toBeVisible();
  const add = page.getByRole("main").getByRole("button", { name: "Додати товар" });
  await expect(add, "головна кнопка порожнього каталогу підписана і на телефоні").toHaveText("Додати товар");
  await add.click();
  const dialog = page.getByRole("dialog", { name: "Новий товар" });
  await dialog.getByLabel("Назва").fill("Кошик плетений");
  await dialog.getByRole("textbox", { name: "Ціна продажу" }).fill("450");
  await dialog.getByRole("textbox", { name: "Закупівельна ціна" }).fill("300");
  await dialog.getByLabel("Зараз у наявності").fill("4");
  await dialog.getByRole("button", { name: "Додати", exact: true }).click();
  await expect(dialog).toBeHidden();

  await go(page, "Головна");
  await expect(step(page, /Додайте товари.*зроблено/)).toBeVisible();
  await expect(step(page, /Запишіть залишки.*зроблено/)).toBeVisible();
  await step(page, "Проведіть перший продаж").click();
  await addToCart(page, "кошик");
  await openCheckout(page);
  await confirmButton(page).click();
  await receipt(page).getByRole("button", { name: "Новий продаж" }).click();
  await expect(receipt(page)).toBeHidden();

  await go(page, "Головна");
  await expect(fact(page, "Виручка")).toContainText("450 ₴");
  await expect(fact(page, "Валовий прибуток")).toContainText("150 ₴");
  await expect(page.getByText("Перші кроки"), "підказки зникають, коли вже нема чого підказувати").toHaveCount(0);
});

test("працівникові не пропонують кроків, на які він не має права", async ({ browser, shop }) => {
  const steps = async (role: "ADMIN" | "MANAGER" | "EMPLOYEE") => {
    const { client } = await shop.employee(role);
    const context = await browser.newContext({ storageState: await client.http.storageState() });
    const page = await context.newPage();
    await open(page, "/");
    const links = page.getByRole("main").getByRole("listitem").getByRole("link");
    const found = await links.evaluateAll((all) => all.map((link) => link.getAttribute("href")));
    await context.close();
    return found;
  };
  expect(await steps("ADMIN")).toEqual(["/products", "/stock/operation?type=RECEIPT", "/sale"]);
  expect(await steps("MANAGER")).toEqual(["/products", "/sale"]);
  expect(await steps("EMPLOYEE")).toEqual(["/sale"]);
});
