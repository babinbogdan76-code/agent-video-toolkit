import { barcodeVideo } from "./support/camera";
import { expect, open, test } from "./support/fixtures";
import { confirmButton, openCheckout, receipt } from "./support/sale";

const CODE = "4820000000017";
const scanner = "Закрити сканер";

/** Штучна камера Chromium показує відео зі штрихкодом. */
test.use({
  permissions: ["camera"],
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-video-capture=${barcodeVideo(CODE)}`,
    ],
  },
});

test("пошук: відомий код відкриває картку товару", async ({ page, shop }) => {
  const product = await shop.product({ name: "Кава мелена", barcode: CODE });
  await open(page, "/products");
  await page.getByRole("button", { name: "Сканувати штрихкод" }).click();
  await expect(page).toHaveURL(`/products/${product.id}`);
  await expect(page.getByRole("heading", { name: "Кава мелена" })).toBeVisible();
});

test("додавання: невідомий код потрапляє в нову картку", async ({ page, shop }) => {
  await shop.product();
  await open(page, "/products");
  await page.getByRole("button", { name: "Сканувати штрихкод" }).click();
  const dialog = page.getByRole("dialog", { name: "Новий товар" });
  await expect(dialog.getByRole("textbox", { name: "Штрихкод" })).toHaveValue(CODE);
  await dialog.getByLabel("Назва").fill("Чай зелений");
  await dialog.getByRole("textbox", { name: "Ціна продажу" }).fill("85");
  await dialog.getByRole("button", { name: "Додати", exact: true }).click();
  await expect(page.getByText("Додано: Чай зелений")).toBeVisible();
  expect(JSON.stringify(await shop.call("GET", `/api/catalog/barcode/${CODE}`))).toContain("Чай зелений");
});

test("продаж: товар у кадрі додається один раз, доки його не приберуть", async ({ page, shop }) => {
  const product = await shop.product({ name: "Кава мелена", barcode: CODE });
  await open(page, "/sale");
  await page.getByRole("button", { name: "Сканувати штрихкод" }).click();
  await expect(
    page
      .getByRole("dialog")
      .getByText(/Кава мелена/)
      .first(),
  ).toBeVisible();
  await page.waitForTimeout(2_500);
  await page.getByRole("button", { name: scanner }).click();
  await expect(page.getByText("1 позиція").first()).toBeVisible();
  await openCheckout(page);
  await confirmButton(page).click();
  await expect(receipt(page)).toBeVisible();
  expect(await shop.stock(product)).toBe(9);
});

test("продаж: невідомий код чути, навіть якщо не дивитися на екран", async ({ page, shop }) => {
  await shop.product();
  await page.addInitScript(() => {
    const tones: number[] = [];
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (this: OscillatorNode, ...when) {
      tones.push(this.frequency.value);
      start.apply(this, when);
    };
    Object.assign(window, { tones });
  });
  await open(page, "/sale");
  await page.getByRole("button", { name: "Сканувати штрихкод" }).click();
  await expect(page.getByText(`Товару з кодом ${CODE} немає в каталозі.`)).toBeVisible();
  // Високий: код зчитано. Низький: товару з ним немає.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { tones: number[] }).tones.map((tone) => tone > 1_000)))
    .toEqual([true, false]);
});

test("інвентаризація: сканування рахує одиниці", async ({ page, shop }) => {
  await shop.product({ name: "Кава мелена", barcode: CODE });
  const { id } = await shop.call("POST", "/api/inventory", {
    warehouseId: shop.warehouseId,
    categoryId: "",
    comment: "",
  });
  await open(page, `/inventory/${id}`);
  await page.getByRole("button", { name: "Сканувати", exact: true }).click();
  await expect(
    page
      .getByRole("dialog")
      .getByText(/Кава мелена/)
      .first(),
  ).toBeVisible();
  await page.getByRole("button", { name: scanner }).click();
  await expect
    .poll(async () => (await shop.call<{ counted: number }>("GET", `/api/inventory/${id}/summary`)).counted)
    .toBe(1);
});

test("камеру заборонено: застосунок пояснює, що робити, і приймає код з клавіатури", async ({ page, shop }) => {
  const product = await shop.product({ name: "Кава мелена", barcode: CODE });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  await open(page, "/products");
  await page.getByRole("button", { name: "Сканувати штрихкод" }).click();
  await expect(page.getByText("Немає дозволу на камеру")).toBeVisible();
  await page.getByLabel("Штрихкод або артикул").fill(CODE);
  await page.getByRole("button", { name: "Ввести" }).click();
  await expect(page).toHaveURL(`/products/${product.id}`);
});

test.describe("поганий зв'язок", () => {
  // Запити через Service Worker тест обірвати не може.
  test.use({ serviceWorkers: "block" });

  test("розпізнавач загубився в мережі: каса лишається на екрані, а сканер вмикається з наступної спроби", async ({
    page,
    shop,
  }) => {
    await shop.product({ name: "Кава мелена", barcode: CODE });
    await open(page, "/sale");
    const again = page.getByRole("button", { name: "Спробувати ще раз" });
    // Спершу губиться код розпізнавача, потім його модуль WebAssembly.
    await page.route("**/_next/static/**/*.js", (route) => route.abort());
    await page.route("**/*.wasm", (route) => route.abort());
    await page.getByRole("button", { name: "Сканувати штрихкод" }).click();
    await expect(page.getByText("Сканер не завантажився")).toBeVisible();
    await page.unroute("**/_next/static/**/*.js");
    const lost = page.waitForEvent("requestfailed", (request) => request.url().endsWith(".wasm"));
    await again.click();
    await lost;
    await expect(again).toBeVisible();
    await page.unroute("**/*.wasm");
    await again.click();
    await expect(
      page
        .getByRole("dialog")
        .getByText(/Кава мелена/)
        .first(),
    ).toBeVisible();
    await page.getByRole("button", { name: scanner }).click();
    await expect(page.getByText("1 позиція").first()).toBeVisible();
  });
});
