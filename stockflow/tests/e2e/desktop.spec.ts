import { expect, open, test } from "./support/fixtures";
import { layoutProblems } from "./support/page-checks";
import { addToCart, productSearch, receipt } from "./support/sale";
import { query } from "./support/shop";

test("каса з клавіатури та ручного сканера: код, Enter, оплата", async ({ page, shop }) => {
  await shop.product({ name: "Чашка", barcode: "4820000000017", price: "150" });
  await open(page, "/sale");
  await expect(productSearch(page), "пошук готовий до сканера одразу").toBeFocused();
  for (let count = 0; count < 2; count++) {
    // Ручний сканер друкує цифри за мілісекунди й завершує клавішею Enter.
    await page.keyboard.type("4820000000017", { delay: 2 });
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Кількість: Чашка" })).toHaveValue(String(count + 1));
  }
  await page.getByRole("button", { name: "Провести продаж" }).click();
  await expect(receipt(page).getByText("300 ₴").first()).toBeVisible();
  expect(await shop.salesCount()).toBe(1);
});

test("чек на мільярд у найвужчому вікні комп'ютера", async ({ page, shop }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await shop.product({ name: "Випалювальна піч", price: "12345678,90", quantity: "96" });
  await open(page, "/sale");
  await addToCart(page, "Випалювальна піч");
  const quantity = page.getByRole("textbox", { name: "Кількість: Випалювальна піч" });
  await quantity.fill("96");
  await quantity.press("Enter");
  await page.getByLabel("Отримано готівкою").fill("30000000000");
  const checkout = page.getByRole("complementary", { name: "Чек" });
  await expect(checkout.getByText("1 185 185 174,40 ₴").last(), "до сплати").toBeVisible();
  await expect(checkout.getByText("28 814 814 825,60 ₴"), "решта").toBeVisible();
  expect(await layoutProblems(page)).toEqual([]);
});

test("бічне меню, таблиці з сортуванням і посилання на картку", async ({ page, shop }) => {
  for (const [name, price] of [
    ["Ваза", "900"],
    ["Чашка", "150"],
    ["Миска", "400"],
  ] as const)
    await shop.product({ name, price });
  await open(page, "/");
  await page.getByRole("navigation").getByRole("link", { name: "Товари" }).first().click();
  await expect(page).toHaveURL(/\/products/);
  const names = () =>
    page
      .locator("tbody tr td:nth-child(2)")
      .evaluateAll((cells) => cells.map((cell) => cell.textContent?.match(/Ваза|Чашка|Миска/)?.[0]));
  await expect.poll(names).toEqual(["Ваза", "Миска", "Чашка"]);
  await open(page, "/products?sort=price");
  await expect.poll(names).toEqual(["Чашка", "Миска", "Ваза"]);
  await page.getByRole("link", { name: /Ваза/ }).click();
  await expect(page.getByRole("heading", { name: "Ваза" })).toBeVisible();
});

test("панель показує лише продажі вибраного періоду і порівнює з попереднім", async ({ page, shop }) => {
  const product = await shop.product({ name: "Чашка", price: "150", cost: "60" });
  const ids: string[] = [];
  for (let count = 0; count < 3; count++) ids.push(((await (await shop.sell(product)).json()) as { id: string }).id);
  // Один продаж переноситься на вчора напряму в базі тесту: через застосунок дату продажу змінити не можна.
  await query("UPDATE sales SET sold_at = sold_at - interval '1 day' WHERE id = $1", [ids[0]]);
  const revenue = page.locator("dl > div").filter({ hasText: "Виручка" }).first();
  await open(page, "/?period=today");
  await expect(revenue).toContainText("300 ₴");
  await expect(revenue, "удвічі більше, ніж учора").toContainText("100");
  await page.getByRole("button", { name: "Вчора" }).click();
  await expect(revenue).toContainText("150 ₴");
  await page.getByRole("button", { name: "7 днів" }).click();
  await expect(revenue).toContainText("450 ₴");
  await page.getByRole("button", { name: "Таблиця: Виручка за днями" }).click();
  const days = page.getByRole("table").first().locator("tbody tr");
  await expect(days).toHaveCount(7);
  await expect(days.nth(5)).toContainText("150 ₴");
  await expect(days.nth(5), "учорашній день закінчився").not.toContainText("триває");
  await expect(days.nth(6)).toContainText("300 ₴");
  await expect(days.nth(6), "менша сьогоднішня сума не виглядає спадом").toContainText("день ще триває");
});
