import type { Page } from "@playwright/test";
import { expect, open, test } from "./support/fixtures";
import { type Product, type Shop, query } from "./support/shop";

const today = new Date().toISOString().slice(0, 10);

async function supplier(shop: Shop, currency = "UAH"): Promise<string> {
  return (
    await shop.call("POST", "/api/suppliers", {
      name: "Гончарня",
      contactName: "",
      phone: "",
      email: "",
      address: "",
      currency,
      notes: "",
    })
  ).id;
}
async function purchase(
  shop: Shop,
  product: Product,
  options: { quantity?: string; unitPrice?: string; shipping?: string; place?: boolean } = {},
): Promise<string> {
  const { quantity = "10", unitPrice = "60", shipping, place = true } = options;
  const { id } = await shop.call("POST", "/api/purchases", {
    supplierId: await supplier(shop),
    warehouseId: shop.warehouseId,
    orderDate: today,
    expectedDate: "",
    currency: "UAH",
    exchangeRate: "1",
    allocationMethod: "BY_VALUE",
    comment: "",
    items: [{ variantId: product.variantId, quantity, unitPrice }],
    costs: shipping ? [{ type: "SHIPPING", amount: shipping, currency: "UAH", exchangeRate: "1", comment: "" }] : [],
    place,
  });
  return id;
}
const menu = async (page: Page, item: string): Promise<void> => {
  await page.getByRole("button", { name: "Інші дії" }).click();
  await page.getByRole("menuitem", { name: item }).click();
};
const confirm = (page: Page) => page.getByRole("alertdialog").or(page.getByRole("dialog"));

test("закупівля в юанях: курс, вага доставки й комісія дають собівартість у гривні", async ({ page, shop }) => {
  const [light, heavy] = [
    await shop.product({ name: "Чохол", quantity: "0", weightKg: "0,1" }),
    await shop.product({ name: "Чайник", quantity: "0", weightKg: "0,9" }),
  ];
  await supplier(shop, "CNY");
  await open(page, "/purchases/new");
  await page.getByLabel("Постачальник").selectOption({ label: "Гончарня" });
  await expect(page.getByLabel("Валюта закупівлі")).toHaveValue("CNY");
  await page.getByLabel(/^Курс/).first().fill("5,8");
  for (const [index, name] of ["Чохол", "Чайник"].entries()) {
    await page.getByRole("combobox", { name: "Знайти товар і додати" }).fill(name);
    await page.getByRole("option", { name: new RegExp(name) }).click();
    await page.getByRole("textbox", { name: "Кількість" }).nth(index).fill("10");
    await page
      .getByLabel("Ціна одиниці")
      .nth(index)
      .fill(index === 0 ? "10" : "50");
  }
  await page.getByRole("button", { name: "Додати", exact: true }).click();
  await page.getByLabel("Сума", { exact: true }).fill("2000");
  await page.getByLabel("Валюта", { exact: true }).last().selectOption("UAH");
  await page.getByLabel("Як розподілити між товарами").selectOption({ label: "За вагою" });
  await page.getByRole("button", { name: "Замовити" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "Отримати" }).click();
  await page.getByRole("button", { name: "Отримати на склад" }).click();
  await expect(page.getByText("Увесь товар на складі")).toBeVisible();
  const cost = async (product: Product): Promise<number> =>
    Number(
      (
        await query<{ total: string }>("SELECT total_cost AS total FROM stock_balances WHERE variant_id = $1", [
          product.variantId,
        ])
      )[0]!.total,
    );
  // Товар: 10 × 10 × 5,8 = 580 і 10 × 50 × 5,8 = 2900. Доставка 2000 ₴ ділиться 1 кг до 9 кг.
  expect(await cost(light)).toBe(780);
  expect(await cost(heavy)).toBe(4700);
});

test("недопоставка: закупівлю завершено без решти, борг лише за отримане", async ({ page, shop }) => {
  const product = await shop.product({ name: "Глечик", quantity: "0" });
  const id = await purchase(shop, product, { shipping: "100" });
  await open(page, `/purchases/${id}/receive`);
  await page.getByRole("textbox", { name: "Отримано: Глечик" }).fill("6");
  await page.getByRole("button", { name: "Отримати на склад" }).dblclick();
  await expect(page.getByText("Товар на складі, решту очікуємо")).toBeVisible();
  expect(await shop.stock(product), "подвійне натискання не подвоює отримання").toBe(6);
  await menu(page, "Завершити без решти");
  await confirm(page).getByRole("button", { name: "Завершити" }).click();
  await expect(page.getByText("Закупівлю завершено")).toBeVisible();
  await expect(page.getByText("Отримано", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  expect(await shop.stock(product)).toBe(6);
  const [row] = await query<{ status: string }>("SELECT status FROM purchases WHERE id = $1", [id]);
  expect(row!.status).toBe("RECEIVED");
});

test("скасована закупівля і видалена чернетка не змінюють залишків", async ({ page, shop }) => {
  const product = await shop.product({ name: "Глечик", quantity: "2" });
  const placed = await purchase(shop, product);
  await open(page, `/purchases/${placed}`);
  await menu(page, "Скасувати закупівлю");
  await confirm(page).getByRole("button", { name: "Скасувати закупівлю" }).click();
  await expect(page.getByText("Закупівлю скасовано")).toBeVisible();
  await expect(page.getByRole("link", { name: "Отримати" })).toHaveCount(0);

  await open(page, "/purchases/new");
  await page.getByLabel("Постачальник").selectOption({ label: "Гончарня" });
  await page.getByRole("combobox", { name: "Знайти товар і додати" }).fill("Глечик");
  await page.getByRole("option", { name: /Глечик/ }).click();
  await page.getByRole("button", { name: "У чернетки" }).click();
  await expect(page.getByText("Чернетка").filter({ visible: true }).first()).toBeVisible();
  await menu(page, "Видалити чернетку");
  await confirm(page).getByRole("button", { name: "Видалити" }).click();
  await expect(page.getByText("Чернетку видалено")).toBeVisible();
  expect(await shop.stock(product)).toBe(2);
  expect(await query("SELECT 1 FROM purchases WHERE tenant_id = $1", [shop.tenantId])).toHaveLength(1);
});

test("калькулятор імпорту: повна собівартість одиниці, збереження і повторне відкриття", async ({ page, shop }) => {
  await open(page, "/calculator");
  const fill = async (values: Record<string, string>): Promise<void> => {
    for (const [name, value] of Object.entries(values))
      await page.getByRole("textbox", { name, exact: false }).first().fill(value);
  };
  await fill({
    "Ціна одиниці": "35",
    Кількість: "100",
    "Вага одиниці": "0,25",
    "Доставка за кілограм": "8",
    "Пакування одиниці": "1",
    "Комісія посередника": "5",
    "Фіксована комісія": "0",
    "Ціна продажу": "550",
    "1 юань": "5,8",
    "1 долар": "41,5",
  });
  await page.getByLabel("Валюта: пакування одиниці").selectOption("CNY");
  // 35 ¥ × 5,8 = 203; 0,25 кг × 8 $ × 41,5 = 83; пакування 1 ¥ = 5,8; комісія 5% від 203 = 10,15. Разом 301,95.
  await expect(page.getByText("301,95 ₴").first()).toBeVisible();
  await expect(page.getByText("248,05 ₴").first(), "прибуток з одиниці").toBeVisible();
  await page.getByRole("button", { name: "Зберегти розрахунок" }).click();
  await page.getByRole("dialog").getByLabel("Назва").fill("Чохли, авіа");
  await page.getByRole("dialog").getByRole("button", { name: "Зберегти" }).click();
  await expect(page.getByText("Розрахунок збережено")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /Чохли, авіа.*301,95/ }).click();
  await expect(page.getByRole("textbox", { name: "Ціна одиниці" })).toHaveValue("35");
  await page.getByRole("button", { name: "Дії: Чохли, авіа" }).click();
  await page.getByRole("menuitem", { name: "Видалити" }).click();
  await confirm(page).getByRole("button", { name: "Видалити" }).click();
  await expect(page.getByText("Розрахунок видалено")).toBeVisible();
  expect(await query("SELECT 1 FROM cost_calculations WHERE tenant_id = $1", [shop.tenantId])).toHaveLength(0);
});

test("постачальник: зміна реквізитів, архів, повернення і захист історії від видалення", async ({ page, shop }) => {
  const product = await shop.product({ name: "Глечик", quantity: "0" });
  await purchase(shop, product);
  await open(page, "/suppliers");
  await page
    .getByRole("link", { name: /Гончарня/ })
    .filter({ visible: true })
    .click();
  const action = async (name: string): Promise<void> => {
    await page.getByRole("button", { name: "Дії з постачальником" }).click();
    await page.getByRole("menuitem", { name }).click();
  };
  await action("Змінити");
  const form = page.getByRole("dialog");
  await form.getByLabel("Назва").fill("Гончарня Опішні");
  await form.getByLabel("Телефон").fill("+380 50 123 45 67");
  await form.getByLabel("Email").fill("не пошта");
  await form.getByRole("button", { name: "Зберегти" }).click();
  await expect(form.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
  await form.getByLabel("Email").fill("opishnia@example.test");
  await form.getByRole("button", { name: "Зберегти" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole("heading", { name: "Гончарня Опішні" })).toBeVisible();
  await expect(page.getByRole("link", { name: /50 123 45 67/ })).toHaveAttribute("href", "tel:+380501234567");

  await action("Видалити");
  await confirm(page).getByRole("button", { name: "Видалити" }).click();
  await expect(page.getByText(/Перенесіть його в архів, історія/)).toBeVisible();
  await expect(confirm(page)).toBeHidden();

  await action("Перенести в архів");
  await confirm(page).getByRole("button", { name: "Перенести" }).click();
  await expect(page.getByText("Його не можна вибрати в новій закупівлі.")).toBeVisible();
  await open(page, "/purchases/new");
  await expect(page.getByLabel("Постачальник").locator("option", { hasText: "Гончарня" })).toHaveCount(0);

  await open(page, "/suppliers?archived=1");
  await page
    .getByRole("link", { name: /Гончарня Опішні/ })
    .filter({ visible: true })
    .click();
  await action("Повернути з архіву");
  await confirm(page).getByRole("button", { name: "Повернути" }).click();
  await expect(page.getByText("Його не можна вибрати в новій закупівлі.")).toBeHidden();
  await open(page, "/purchases/new");
  await expect(page.getByLabel("Постачальник").locator("option", { hasText: "Гончарня Опішні" })).toHaveCount(1);
});
