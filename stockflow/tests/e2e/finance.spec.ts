import type { Page } from "@playwright/test";
import { today } from "../support/dates";
import { expect, isPhone, open, test } from "./support/fixtures";
import { pickProduct } from "./support/pick";
import { type Product, type Shop, query } from "./support/shop";

const sale = async (shop: Shop, product: Product, quantity: string): Promise<string> =>
  ((await (await shop.sell(product, quantity)).json()) as { id: string }).id;
const menu = async (page: Page, item: string): Promise<void> => {
  await page
    .getByRole("button", { name: /^Дії з витратою/ })
    .filter({ visible: true })
    .first()
    .click();
  await page.getByRole("menuitem", { name: item }).click();
};

test("обмін з доплатою: старий товар на складі, новий продано, гроші лише за різницю", async ({ page, shop }) => {
  const [cup, bowl] = [
    await shop.product({ name: "Склянка", price: "150" }),
    await shop.product({ name: "Миска", price: "200", cost: "100" }),
  ];
  const id = await sale(shop, cup, "2");
  await open(page, `/sales/${id}/return`);
  await page.getByRole("textbox", { name: "Кількість до повернення: Склянка" }).fill("1");
  await page.getByRole("button", { name: "Не підійшов" }).click();
  await page.getByRole("radio", { name: "Інший товар" }).click();
  await pickProduct(page, "Миска", page.getByRole("combobox", { name: "Товар на обмін" }));
  await expect(page.getByText("50 ₴").filter({ visible: true }).first(), "доплата покупця").toBeVisible();
  await page.getByRole("button", { name: "Провести обмін" }).dblclick();
  await expect(page).toHaveURL(`/sales/${id}`);
  expect([await shop.stock(cup), await shop.stock(bowl)]).toEqual([9, 9]);
  const [cash] = await query<{ total: string }>(
    "SELECT SUM(CASE WHEN direction = 'IN' THEN amount ELSE -amount END) AS total FROM payments WHERE tenant_id = $1 AND method <> 'EXCHANGE' AND voided_at IS NULL",
    [shop.tenantId],
  );
  expect(Number(cash!.total), "300 за дві склянки і 50 доплати").toBe(350);
  expect(await query("SELECT 1 FROM returns WHERE tenant_id = $1", [shop.tenantId])).toHaveLength(1);
});

test("брак не повертається на склад, а більше проданого повернути не можна", async ({ page, shop }) => {
  const cup = await shop.product({ name: "Склянка" });
  const id = await sale(shop, cup, "2");
  await open(page, `/sales/${id}/return`);
  const input = page.getByRole("textbox", { name: "Кількість до повернення: Склянка" });
  await input.fill("5");
  await page.getByRole("button", { name: "Не підійшов" }).click();
  await expect(page.getByText("Можна повернути не більше 2 шт.")).toBeVisible();
  await page.getByRole("button", { name: "Повернути", exact: true }).click();
  expect(
    (
      await shop.send("POST", `/api/sales/${id}/returns`, {
        reason: "CHANGED_MIND",
        comment: "",
        items: [],
        refunds: [],
        exchange: null,
      })
    ).status(),
  ).toBe(422);
  expect(
    await query("SELECT 1 FROM returns WHERE tenant_id = $1", [shop.tenantId]),
    "повернення понад продане не створено",
  ).toHaveLength(0);

  await input.fill("2");
  await page.getByRole("button", { name: "Брак", exact: true }).click();
  await page.getByRole("button", { name: "Повернути 300 ₴" }).click();
  await expect(page.getByText("проведено на 300 ₴")).toBeVisible();
  expect(await shop.stock(cup)).toBe(8);
  await open(page, `/sales/${id}`);
  await expect(
    page.getByRole("link", { name: "Повернення", exact: true }),
    "повернуто все: дії більше немає",
  ).toHaveCount(0);
});

test("витрата: неоплачена, оплата, зміна і видалення", async ({ page, shop }) => {
  await open(page, "/expenses?add=1");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Сума").fill("1200,50");
  await dialog.getByLabel("Категорія").selectOption({ label: "Оренда" });
  await dialog.getByLabel("Опис").fill("Точка на ринку");
  const paid = dialog.getByRole("switch", { name: "Оплачено" });
  if (await paid.isChecked()) await paid.click();
  await dialog.getByRole("button", { name: "Додати" }).dblclick();
  await expect(page.getByText("Витрату додано")).toBeVisible();
  expect(
    await query("SELECT 1 FROM expenses WHERE tenant_id = $1", [shop.tenantId]),
    "подвійне натискання не дублює витрату",
  ).toHaveLength(1);

  await open(page, "/finance");
  await expect(page.getByText("1 200,50 ₴").filter({ visible: true }).first()).toBeVisible();
  await open(page, "/expenses");
  await menu(page, "Оплатити");
  await dialog.getByRole("button", { name: /Зберегти|Оплатити/ }).click();
  await expect(page.getByText("Оплату збережено")).toBeVisible();

  await menu(page, "Змінити");
  await dialog.getByLabel("Сума").fill("1100");
  await dialog.getByRole("button", { name: "Зберегти" }).click();
  await expect(page.getByText("Витрату змінено")).toBeVisible();
  const payments = await query<{ amount: string; voided: boolean }>(
    "SELECT amount, voided_at IS NOT NULL AS voided FROM payments WHERE tenant_id = $1 ORDER BY created_at",
    [shop.tenantId],
  );
  expect(
    payments.map(({ amount, voided }) => [Number(amount), voided]),
    "старий платіж анульовано, а не переписано",
  ).toEqual([
    [1200.5, true],
    [1100, false],
  ]);

  await menu(page, "Видалити");
  await page.getByRole("alertdialog").or(dialog).getByRole("button", { name: "Видалити" }).click();
  await expect(page.getByText("Витрату видалено")).toBeVisible();
  const [left] = await query<{ total: string }>(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE tenant_id = $1 AND voided_at IS NULL",
    [shop.tenantId],
  );
  expect(Number(left!.total)).toBe(0);
});

test("категорія й постачальник в архіві лишаються в записаній витраті та в доборі списку", async ({ page, shop }) => {
  const categoryId = (await shop.call("POST", "/api/expense-categories", { name: "Обладнання", isOperating: true })).id;
  const supplierId = await shop.supplier("Майстерня меблів");
  await shop.call("POST", "/api/expenses", {
    categoryId,
    supplierId,
    description: "Вітрина",
    amount: "5000",
    currency: "UAH",
    exchangeRate: "1",
    expenseDate: today(),
    payment: null,
  });
  await shop.call("DELETE", `/api/expense-categories/${categoryId}`);
  await shop.call("POST", `/api/suppliers/${supplierId}/archive`, { archived: true });

  await open(page, `/expenses?category=${categoryId}`);
  if (isPhone(page)) await page.getByRole("button", { name: "Фільтри, вибрано: 1" }).click();
  await expect(page.getByLabel("Категорія").filter({ visible: true }).locator("option:checked")).toHaveText(
    "Обладнання (в архіві)",
  );
  if (isPhone(page)) await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await menu(page, "Змінити");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Категорія").locator("option:checked")).toHaveText("Обладнання (в архіві)");
  await expect(dialog.getByLabel("Постачальник").locator("option:checked")).toHaveText("Майстерня меблів (в архіві)");
  await dialog.getByLabel("Сума").fill("5100");
  await dialog.getByRole("button", { name: "Зберегти" }).click();
  await expect(page.getByText("Витрату змінено")).toBeVisible();
  expect(
    await query("SELECT 1 FROM expenses WHERE category_id = $1 AND supplier_id = $2 AND amount = 5100", [
      categoryId,
      supplierId,
    ]),
  ).toHaveLength(1);

  await open(page, "/expenses?add=1");
  await expect(dialog.getByLabel("Категорія").getByRole("option", { name: /Обладнання/ })).toHaveCount(0);
});

test("власна категорія витрат, яка не зменшує прибуток", async ({ page, shop }) => {
  await open(page, "/expenses/categories");
  await page.getByRole("button", { name: "Додати категорію" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Назва").fill("Обладнання");
  await dialog.getByRole("switch", { name: "Зменшує прибуток" }).click();
  await dialog.getByRole("button", { name: "Додати" }).click();
  await expect(page.getByText("Категорію додано")).toBeVisible();
  const [category] = await query<{ id: string; is_operating: boolean }>(
    "SELECT id, is_operating FROM expense_categories WHERE tenant_id = $1 AND name = 'Обладнання'",
    [shop.tenantId],
  );
  expect(category!.is_operating).toBe(false);
  await shop.call("POST", "/api/expenses", {
    categoryId: category!.id,
    supplierId: "",
    description: "Вітрина",
    amount: "5000",
    currency: "UAH",
    exchangeRate: "1",
    expenseDate: today(),
    payment: null,
  });
  const cup = await shop.product({ name: "Склянка" });
  await sale(shop, cup, "1");
  await open(page, "/");
  await expect(
    page.locator("dl > div").filter({ hasText: "Чистий прибуток" }).filter({ visible: true }).first(),
  ).toContainText("90 ₴");
});
