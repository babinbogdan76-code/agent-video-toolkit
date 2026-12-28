import type { Page } from "@playwright/test";
import { today } from "../support/dates";
import { expect, open, test } from "./support/fixtures";
import { addToCart, confirmButton, openCheckout, receipt } from "./support/sale";
import { type Product, type Shop, query } from "./support/shop";

const count = async (shop: Shop, table: string): Promise<number> =>
  Number(
    (await query<{ count: string }>(`SELECT COUNT(*) FROM ${table} WHERE tenant_id = $1`, [shop.tenantId]))[0]!.count,
  );
const supplier = async (shop: Shop): Promise<string> =>
  (
    await shop.call("POST", "/api/suppliers", {
      name: "Гончарня",
      contactName: "",
      phone: "",
      email: "",
      address: "",
      currency: "UAH",
      notes: "",
    })
  ).id;
const pick = async (page: Page): Promise<void> => {
  await page.getByRole("combobox", { name: "Знайти товар і додати" }).fill("Глечик");
  await page.getByRole("option", { name: /Глечик/ }).click();
};

interface Form {
  name: string;
  /** Відкриває форму й заповнює її. Товар «Глечик», 10 шт., уже є. */
  fill: (page: Page, shop: Shop, jug: Product) => Promise<void>;
  button: string;
  done: RegExp;
  /** Таблиця, у якій одна операція лишає один новий рядок. */
  table: string;
}

const FORMS: Form[] = [
  {
    name: "складська операція",
    fill: async (page) => {
      await open(page, "/stock/operation?type=WRITE_OFF");
      await pick(page);
      await page.getByRole("button", { name: "Для власних потреб" }).click();
    },
    button: "Списати",
    done: /Товар списано/,
    table: "stock_movements",
  },
  {
    name: "закупівля",
    fill: async (page, shop) => {
      await supplier(shop);
      await open(page, "/purchases/new");
      await page.getByLabel("Постачальник").selectOption({ label: "Гончарня" });
      await pick(page);
      await page.getByLabel("Ціна одиниці").fill("60");
    },
    button: "Замовити",
    done: /Закупівлю З-00001 збережено/,
    table: "purchases",
  },
  {
    name: "часткове отримання",
    fill: async (page, shop, jug) => {
      const { id } = await shop.call("POST", "/api/purchases", {
        supplierId: await supplier(shop),
        warehouseId: shop.warehouseId,
        orderDate: today(),
        expectedDate: "",
        currency: "UAH",
        exchangeRate: "1",
        allocationMethod: "BY_VALUE",
        comment: "",
        items: [{ variantId: jug.variantId, quantity: "10", unitPrice: "60" }],
        costs: [],
        place: true,
      });
      await open(page, `/purchases/${id}/receive`);
      await page.getByRole("textbox", { name: "Отримано: Глечик" }).fill("4");
    },
    button: "Отримати на склад",
    done: /Товар на складі/,
    table: "stock_movements",
  },
  {
    name: "часткове повернення",
    fill: async (page, shop, jug) => {
      const { id } = (await (await shop.sell(jug, "3")).json()) as { id: string };
      await open(page, `/sales/${id}/return`);
      await page.getByRole("textbox", { name: "Кількість до повернення: Глечик" }).fill("1");
      await page.getByRole("button", { name: "Не підійшов" }).click();
    },
    button: "Повернути 150 ₴",
    done: /проведено на 150\s₴/,
    table: "returns",
  },
  {
    name: "картка товару",
    fill: async (page) => {
      await open(page, "/products/new");
      await page.getByLabel("Назва").first().fill("Миска");
      await page.getByRole("textbox", { name: "Ціна продажу" }).fill("90");
    },
    button: "Додати товар",
    done: /Товар додано/,
    table: "products",
  },
];

/**
 * Сервер уже відповів, а наступна сторінка ще відкривається: на повільній мережі це секунди, і весь цей час форма
 * на екрані. Людина, яка не помітила змін, натискає ще раз. Друга операція з'явитися не повинна.
 */
for (const { name, fill, button, done, table } of FORMS) {
  test(`${name}: повторне натискання, поки відкривається наступна сторінка, нічого не проводить`, async ({
    page,
    shop,
  }) => {
    await fill(page, shop, await shop.product({ name: "Глечик" }));
    const before = await count(shop, table);
    const form = page.url();
    let release = (): void => undefined;
    const slow = new Promise<void>((resolve) => (release = resolve));
    await page.route(/[?&]_rsc=/, async (route) => {
      await slow;
      await route.continue();
    });

    // Палець торкається місця, де кнопка зараз: після першого натискання ховається клавіатура і панель зсувається.
    const submit = (await page.getByRole("button", { name: button, exact: true }).last().elementHandle())!;
    const press = async (): Promise<void> => {
      const { x, y, width, height } = (await submit.boundingBox())!;
      await page.mouse.click(x + width / 2, y + height / 2);
    };
    await press();
    await expect(page.getByText(done).first()).toBeVisible();
    await press();
    await page.waitForTimeout(500);
    expect(page.url(), "форма ще на екрані").toBe(form);
    expect(await count(shop, table)).toBe(before + 1);
    release();
    await expect(page).not.toHaveURL(form);
    expect(await count(shop, table)).toBe(before + 1);
  });
}

test("копія товару: доки вона відкривається, меню не дає створити другу", async ({ page, shop }) => {
  const jug = await shop.product({ name: "Глечик" });
  await open(page, `/products/${jug.id}`);
  let release = (): void => undefined;
  const slow = new Promise<void>((resolve) => (release = resolve));
  await page.route(/[?&]_rsc=/, async (route) => {
    await slow;
    await route.continue();
  });
  await page.getByRole("button", { name: "Дії з товаром" }).click();
  await page.getByRole("menuitem", { name: "Створити копію" }).click();
  await expect(page.getByText(/Копію створено/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Дії з товаром" })).toBeDisabled();
  release();
  await expect(page).toHaveURL(/\/edit$/);
  expect(await count(shop, "products")).toBe(2);
});

test("продаж: другий дотик, що припав уже на чек, не закриває його непрочитаним", async ({ page, shop }) => {
  await shop.product({ name: "Глечик" });
  await open(page, "/sale");
  await addToCart(page, "Глечик");
  await openCheckout(page);
  await confirmButton(page).click();
  const again = receipt(page).getByRole("button", { name: "Новий продаж" });
  // Чек ще виїжджає знизу, коли на нього припадає другий дотик.
  await again.dispatchEvent("click");
  await expect(receipt(page)).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(receipt(page)).toBeVisible();
  await again.click();
  await expect(receipt(page)).toBeHidden();
  expect(await shop.salesCount()).toBe(1);
});
