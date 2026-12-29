import type { Locator, Page } from "@playwright/test";
import { expect, open, test } from "./support/fixtures";
import { layoutProblems } from "./support/page-checks";
import { pickProduct } from "./support/pick";
import { addToCart, confirmButton, openCheckout, receipt } from "./support/sale";
import type { Product, Shop } from "./support/shop";

/*
 * Суми, які з'являються лише під час заповнення форми. Найвужчий екран, ціна понад 12 мільйонів, рахунок на сотні
 * мільйонів: жодне число не обрізане, не розірване і не ширше за свою картку.
 */
test.use({ viewport: { width: 320, height: 640 } });
test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: "reduce" }));

const KILN = "Випалювальна піч для великої кераміки";
const kiln = (shop: Shop, name = KILN): Promise<Product> =>
  shop.product({ name, price: "12345678,90", cost: "9876543,21", quantity: "24" });

/** Набране число видно в полі від першої цифри до останньої. */
const readable = async (field: Locator, name: string): Promise<void> => {
  await field.blur();
  const spare = await field.evaluate((input: HTMLInputElement) => {
    const style = getComputedStyle(input);
    const text = document.createElement("span");
    text.textContent = input.value;
    const { font, fontStretch, fontVariantNumeric } = style;
    Object.assign(text.style, { font, fontStretch, fontVariantNumeric, position: "absolute", whiteSpace: "pre" });
    document.body.append(text);
    const { width } = text.getBoundingClientRect();
    text.remove();
    // Не clientWidth: Chrome рахує його для полів без відступів, інші браузери з відступами.
    const { borderLeftWidth, paddingLeft, paddingRight, borderRightWidth } = style;
    const taken = [borderLeftWidth, paddingLeft, paddingRight, borderRightWidth].map(parseFloat);
    return taken.reduce((left, one) => left - one, input.offsetWidth) - width;
  });
  expect(spare, `${name}: число видно повністю, вільного місця в пікселях`).toBeGreaterThan(0);
};

const fits = async (page: Page, step: string): Promise<void> => {
  // Вікно, що виїжджає знизу, займає своє місце лише після руху.
  await page.evaluate(() => Promise.all(document.getAnimations().map(({ finished }) => finished.catch(() => null))));
  expect(await layoutProblems(page), step).toEqual([]);
};

test("продаж на сотні мільйонів: кошик, знижки, решта й підсумок", async ({ page, shop }) => {
  await kiln(shop);
  await open(page, "/sale");
  await addToCart(page, KILN);
  await openCheckout(page);
  const quantity = page.getByRole("textbox", { name: `Кількість: ${KILN}` });
  await quantity.fill("24");
  await quantity.press("Enter");
  await expect(page.getByRole("dialog").getByText("296 296 293,60 ₴").last()).toBeVisible();
  await fits(page, "чек");
  await page.getByRole("button", { name: `Знижка на ${KILN}` }).click();
  await page.getByRole("textbox", { name: `Знижка на ${KILN}` }).fill("10");
  await page.getByRole("button", { name: "Знижка на чек" }).click();
  await page.getByLabel("Знижка на весь чек").fill("5");
  await page.getByLabel("Отримано готівкою").fill("500000000");
  await expect(page.getByRole("dialog").getByText("253 333 331,03 ₴").last()).toBeVisible();
  await fits(page, "чек зі знижками й рештою");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await fits(page, "панель під списком товарів");
  await openCheckout(page);
  await confirmButton(page).click();
  await expect(receipt(page).getByText("246 666 668,97 ₴"), "решта").toBeVisible();
  await fits(page, "підсумок");
});

test("повернення й обмін на сотні мільйонів", async ({ page, shop }) => {
  const sold = await kiln(shop);
  await kiln(shop, "Муфельна піч з програмним керуванням");
  const { id } = (await (await shop.sell(sold, "12", "148148146.80")).json()) as { id: string };
  await open(page, `/sales/${id}/return`);
  await page.getByRole("textbox", { name: `Кількість до повернення: ${KILN}` }).fill("12");
  await page.getByRole("button", { name: "Не підійшов" }).click();
  await expect(page.getByRole("button", { name: "Повернути 148 148 146,80 ₴" })).toBeVisible();
  await fits(page, "повернення");
  await page.getByRole("radio", { name: "Інший товар" }).click();
  await pickProduct(page, "Муфельна", page.getByRole("combobox", { name: "Товар на обмін" }));
  await page.getByRole("textbox", { name: /^Кількість: Муфельна/ }).fill("24");
  await page.getByRole("button", { name: /^Знижка на Муфельна/ }).click();
  await page.getByRole("textbox", { name: /^Знижка на Муфельна/ }).fill("10");
  await expect(page.getByText("118 518 517,44 ₴").first(), "доплата").toBeVisible();
  await fits(page, "обмін");
});

test("закупівля в доларах на сотні мільйонів гривень", async ({ page, shop }) => {
  await kiln(shop);
  await shop.supplier("Гончарня", "USD");
  await open(page, "/purchases/new");
  await page.getByLabel("Постачальник").selectOption({ label: "Гончарня" });
  await page.getByLabel(/^Курс/).first().fill("41,55");
  await pickProduct(page, KILN);
  await page.getByRole("textbox", { name: "Кількість" }).first().fill("1200");
  const price = page.getByLabel("Ціна одиниці").first();
  await price.fill("12345,67");
  await page.getByRole("button", { name: "Додати", exact: true }).click();
  const cost = page.getByLabel("Сума", { exact: true });
  await cost.fill("987654,32");
  await expect(page.getByText("14 814 804 $").first()).toBeVisible();
  await readable(price, "ціна");
  await readable(cost, "сума доставки");
  await fits(page, "нова закупівля");
  await page.getByRole("button", { name: "Замовити" }).click();
  await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}$/);
  await fits(page, "картка закупівлі");
});

test("надходження мільйона штук за мільйонною ціною", async ({ page, shop }) => {
  await kiln(shop);
  await open(page, "/stock/operation?type=RECEIPT");
  await pickProduct(page, KILN);
  const quantity = page.getByRole("textbox", { name: `Кількість: ${KILN}` });
  await quantity.fill("1234567");
  const cost = page.getByLabel("Собівартість одиниці, ₴");
  await cost.fill("12345678,90");
  await readable(quantity, "кількість");
  await readable(cost, "собівартість");
  await fits(page, "надходження");
});
