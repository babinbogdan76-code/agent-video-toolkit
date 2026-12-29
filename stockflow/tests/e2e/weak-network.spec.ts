import { expect, holdScripts, open, started, test } from "./support/fixtures";
import { pickProduct, suggestions } from "./support/pick";
import { confirmButton, openCheckout, productSearch, receipt } from "./support/sale";
import { query } from "./support/shop";

// Запити через Service Worker тест обірвати не може.
test.use({ serviceWorkers: "block" });

test("бібліотека графіків загубилася: числа лишаються на екрані, а графіки з'являються з наступної спроби", async ({
  page,
  shop,
}) => {
  await shop.sell(await shop.product({ name: "Кава мелена", price: "150" }), "2");
  // Сторінка відкривається без перешкод, а все, що вона просить потім, губиться.
  const own = new Set((await (await page.request.get("/")).text()).match(/\/_next\/static\/chunks\/[^"\\]*\.js/g));
  await page.route("**/_next/static/chunks/*.js", (route) =>
    own.has(new URL(route.request().url()).pathname) ? route.continue() : route.abort(),
  );
  await open(page, "/");
  const failed = page.getByText("Графік не завантажився");
  await expect(failed.first()).toBeVisible();
  await expect(page.getByText("300 ₴").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("button", { name: /^Таблиця: Виручка/ }).click();
  await expect(page.getByRole("table").getByText("300 ₴")).toBeVisible();
  await page.getByRole("button", { name: /^Графік: Виручка/ }).click();
  await expect(failed).toHaveCount(await page.getByRole("button", { name: /^Таблиця:/ }).count());

  await page.unroute("**/_next/static/chunks/*.js");
  await page.getByRole("button", { name: "Спробувати ще раз" }).first().click();
  // Одного натискання досить для всіх графіків сторінки.
  await expect(failed).toHaveCount(0);
  await expect(page.locator("main .recharts-surface").first()).toBeVisible();
});

test("числа, склад і коментар введено раніше, ніж сторінка ожила: проводиться саме те, що на екрані", async ({
  page,
  shop,
}) => {
  const market = await shop.warehouse("Ринок");
  const jug = await shop.product({ name: "Глечик", quantity: "0" });
  const id = await shop.purchase(jug);
  const received = page.getByRole("textbox", { name: "Отримано: Глечик" });
  const arrive = await holdScripts(page);
  await page.goto(`/purchases/${id}/receive`, { waitUntil: "domcontentloaded" });
  await expect(received).toHaveValue("10");
  await received.fill("3");
  await page.getByLabel("На який склад").selectOption({ label: "Ринок" });
  await page.getByLabel("Коментар").fill("Накладна 17");
  arrive();
  await started(page);
  await expect(page.getByText("Буде оприбутковано 1 позицію, усього 3 од.")).toBeVisible();
  await expect(received).toHaveValue("3");
  // Кнопки кроку рахують від введеного числа, а не від того, що намалював сервер.
  await page.getByRole("button", { name: "Збільшити" }).click();
  await expect(received).toHaveValue("4");
  await page.getByRole("button", { name: "Отримати на склад" }).click();
  await expect(page.getByText(/Товар на складі/)).toBeVisible();
  expect([await shop.stock(jug, market), await shop.stock(jug, shop.warehouseId)]).toEqual([4, 0]);
  const [recorded] = await query<{ comment: string }>("SELECT comment FROM purchase_receipts WHERE purchase_id = $1", [
    id,
  ]);
  expect(recorded!.comment).toBe("Накладна 17");
});

test("на касі склад і товар вибрано раніше, ніж сторінка ожила: продаж іде з цього складу", async ({ page, shop }) => {
  const market = await shop.warehouse("Ринок");
  const jug = await shop.product({ name: "Глечик", quantity: "10" });
  await shop.product({ name: "Чашка" });
  await shop.call("POST", "/api/stock/operations", {
    type: "TRANSFER",
    warehouseId: shop.warehouseId,
    toWarehouseId: market,
    reason: "",
    items: [{ variantId: jug.variantId, quantity: "4" }],
  });
  const arrive = await holdScripts(page);
  await page.goto("/sale", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Склад, з якого продаємо").filter({ visible: true }).selectOption({ label: "Ринок" });
  await productSearch(page).fill("глеч");
  arrive();
  await started(page);
  await expect(suggestions(page)).toHaveAttribute("aria-busy", "false");
  await suggestions(page)
    .getByRole("option", { name: /Глечик.*4\sшт/ })
    .click();
  await openCheckout(page);
  await confirmButton(page).click();
  await expect(receipt(page)).toBeVisible();
  expect([await shop.stock(jug, market), await shop.stock(jug, shop.warehouseId)]).toEqual([3, 6]);
});

test("пошук у списку набрано раніше, ніж сторінка ожила: список відфільтровано", async ({ page, shop }) => {
  await shop.product({ name: "Глечик" });
  await shop.product({ name: "Чашка" });
  const arrive = await holdScripts(page);
  await page.goto("/products", { waitUntil: "domcontentloaded" });
  const search = page.getByRole("searchbox", { name: "Назва, артикул, код" });
  await search.fill("глеч");
  arrive();
  await expect(page).toHaveURL(/[?&]q=/);
  await expect(search).toHaveValue("глеч");
  await expect(page.getByRole("link", { name: /Глечик/ }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Чашка/ })).toHaveCount(0);
});

test("чернетка форми і введене раніше, ніж сторінка ожила: на екрані й те, й те", async ({ page, shop }) => {
  await shop.product({ name: "Глечик", quantity: "10" });
  await shop.supplier();
  await open(page, "/purchases/new");
  await page.getByLabel("Постачальник").selectOption({ label: "Гончарня" });
  await pickProduct(page, "Глечик");
  await open(page, "/stock/operation?type=WRITE_OFF");
  await pickProduct(page, "Глечик");
  const quantity = page.getByRole("textbox", { name: "Кількість: Глечик" });
  await quantity.fill("4");

  // Телефон вивантажив застосунок, і тепер він відкривається знову.
  const arrive = await holdScripts(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByLabel("Причина списання").fill("Тріснули");
  arrive();
  await expect(quantity).toHaveValue("4");
  await expect(page.getByLabel("Причина списання")).toHaveValue("Тріснули");

  const arriveAgain = await holdScripts(page);
  await page.goto("/purchases/new", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Коментар").fill("Терміново");
  arriveAgain();
  await expect(page.getByLabel("Постачальник").locator("option:checked")).toHaveText("Гончарня");
  await expect(page.locator("main").getByText("Глечик")).toBeVisible();
  await expect(page.getByLabel("Коментар")).toHaveValue("Терміново");
});
