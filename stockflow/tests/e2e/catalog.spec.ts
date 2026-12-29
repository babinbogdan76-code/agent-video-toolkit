import type { Page } from "@playwright/test";
import sharp from "sharp";
import { expect, open, test } from "./support/fixtures";
import { productSearch } from "./support/sale";
import { query } from "./support/shop";

const card = (page: Page, name: string) => page.getByRole("link", { name: new RegExp(name) }).filter({ visible: true });
const catalog = async (page: Page, params = ""): Promise<void> => open(page, `/products${params}`);

test("повна картка: варіанти зі своїми артикулами, цінами та залишками", async ({ page, shop }) => {
  await open(page, "/products/new");
  await page
    .getByRole("button", { name: "Зберегти" })
    .or(page.getByRole("button", { name: "Додати товар" }))
    .last()
    .click();
  await expect(page.getByText("Вкажіть назву товару")).toBeVisible();

  await page.getByLabel("Назва").fill("Футболка бавовняна");
  await page.getByRole("button", { name: "Є кілька кольорів, розмірів або моделей" }).click();
  for (const [index, color] of ["Чорний", "Білий"].entries()) {
    await page.getByLabel("Колір").nth(index).fill(color);
    await page
      .getByRole("textbox", { name: "Ціна продажу" })
      .nth(index)
      .fill(index === 0 ? "450" : "400");
    await page.getByRole("textbox", { name: "Закупівельна ціна" }).nth(index).fill("200");
    await page
      .getByLabel("Зараз у наявності")
      .nth(index)
      .fill(index === 0 ? "3" : "5");
  }
  await page
    .getByRole("button", { name: "Зберегти" })
    .or(page.getByRole("button", { name: "Додати товар" }))
    .last()
    .click();
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Футболка бавовняна" })).toBeVisible();

  const variants = await query<{ sku: string; color: string; quantity: string; total_cost: string }>(
    "SELECT v.sku, v.color, b.quantity, b.total_cost FROM product_variants v JOIN stock_balances b ON b.variant_id = v.id WHERE v.tenant_id = $1 ORDER BY v.color DESC",
    [shop.tenantId],
  );
  expect(variants.map(({ color, quantity, total_cost: cost }) => [color, Number(quantity), Number(cost)])).toEqual([
    ["Чорний", 3, 600],
    ["Білий", 5, 1000],
  ]);
  expect(new Set(variants.map(({ sku }) => sku)).size).toBe(2);
});

test("пошук не зважає на регістр і знаходить за назвою, артикулом, штрихкодом, категорією та постачальником", async ({
  page,
  shop,
}) => {
  const categoryId = (await shop.call("POST", "/api/categories", { name: "Їдальня", parentId: "" })).id;
  const supplierId = (
    await shop.call("POST", "/api/suppliers", {
      name: "Ґанок і Ко",
      contactName: "",
      phone: "",
      email: "",
      address: "",
      currency: "UAH",
      notes: "",
    })
  ).id;
  const jug = await shop.product({ name: "Їжачок-сільничка", categoryId, sku: "ЇЖ-77", barcode: "4820000000017" });
  await shop.product({ name: "Підставка дерев'яна" });
  await shop.call("POST", "/api/products/bulk", { action: "supplier", ids: [jug.id], supplierId });
  for (const text of ["їЖАЧОК", "їж-77", "4820000000017", "їдальня", "ґанок"]) {
    await catalog(page, `?q=${encodeURIComponent(text)}`);
    await expect(card(page, "Їжачок-сільничка"), text).toBeVisible();
    await expect(card(page, "Підставка"), text).toHaveCount(0);
  }
  await catalog(page, `?q=${encodeURIComponent("деревʼяна")}`);
  await expect(card(page, "Підставка"), "інший знак апострофа").toBeVisible();

  // Пошук під час введення: запит іде після паузи, а не на кожну літеру.
  let requests = 0;
  page.on("request", (request) => void (request.url().includes("/api/catalog") && requests++));
  await open(page, "/sale");
  requests = 0;
  await productSearch(page).pressSequentially("їжачок", { delay: 30 });
  await expect(page.getByText("Їжачок-сільничка").filter({ visible: true }).first()).toBeVisible();
  expect(requests).toBeLessThanOrEqual(2);
});

test("пошук у повільній мережі: дописане, поки сервер думає, не губиться", async ({ page, shop }) => {
  await shop.product({ name: "Кавник" });
  await shop.product({ name: "Никелева ложка" });
  await open(page, "/products");
  const asked: string[] = [];
  await page.route(/\/products\?.*_rsc=/, async (route) => {
    asked.push(new URL(route.request().url()).searchParams.get("q") ?? "");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  const field = page.getByRole("searchbox");
  await field.pressSequentially("кав");
  await expect.poll(() => asked).toContain("кав");
  await field.pressSequentially("ник");
  await expect(field).toHaveValue("кавник");
  await expect(page).toHaveURL(`/products?q=${encodeURIComponent("кавник")}`);
  await expect(card(page, "Никелева")).toHaveCount(0);
  await expect(card(page, "Кавник")).toBeVisible();
  await expect(field).toHaveValue("кавник");
  await page.getByRole("button", { name: "Очистити пошук" }).click();
  await expect(page).toHaveURL("/products");
  await expect(card(page, "Никелева")).toBeVisible();
  await expect(field).toHaveValue("");
});

test("категорії: вкладеність, перейменування і захист від видалення непорожньої", async ({ page, shop }) => {
  const parentId = (await shop.call("POST", "/api/categories", { name: "Одяг", parentId: "" })).id;
  await shop.product({ name: "Шапка", categoryId: parentId });
  await open(page, "/products/categories");
  const dialog = page.getByRole("dialog");

  await page.getByRole("button", { name: "Додати категорію" }).first().click();
  await dialog.getByLabel("Назва").fill("Шкарпетки");
  await dialog.getByLabel("Входить до категорії").selectOption({ label: "Одяг" });
  await dialog.getByRole("button", { name: "Додати" }).click();
  await expect(page.getByText("Категорію додано")).toBeVisible();

  await page.getByRole("button", { name: "Дії з категорією «Шкарпетки»" }).click();
  await page.getByRole("menuitem", { name: "Змінити" }).click();
  await dialog.getByLabel("Назва").fill("Шкарпетки й панчохи");
  await dialog.getByRole("button", { name: "Зберегти" }).click();
  await expect(page.getByRole("link", { name: /Шкарпетки й панчохи/ })).toBeVisible();

  const remove = async (name: string): Promise<void> => {
    await page.getByRole("button", { name: `Дії з категорією «${name}»` }).click();
    await page.getByRole("menuitem", { name: "Видалити" }).click();
    await page.getByRole("alertdialog").or(dialog).getByRole("button", { name: "Видалити" }).click();
  };
  await remove("Одяг");
  await expect(page.getByText("Спочатку видаліть або перенесіть підкатегорії.")).toBeVisible();
  await page
    .getByRole("region", { name: /Повідомлення/ })
    .getByRole("button", { name: "Закрити" })
    .click();
  await remove("Шкарпетки й панчохи");
  await expect(page.getByText("Категорію видалено")).toBeVisible();
  await page
    .getByRole("region", { name: /Повідомлення/ })
    .getByRole("button", { name: "Закрити" })
    .click();
  await remove("Одяг");
  await expect(page.getByText("У категорії є 1 товар")).toBeVisible();
});

test("копія, архів і видалення: товар з історією не зникає з обліку", async ({ page, shop }) => {
  const sold = await shop.product({ name: "Глечик", quantity: "1" });
  await shop.sell(sold);
  const menu = async (item: string): Promise<void> => {
    await page.getByRole("button", { name: "Дії з товаром" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));

  await open(page, `/products/${sold.id}`);
  await menu("Видалити");
  await confirm.getByRole("button", { name: "Видалити" }).click();
  await expect(page.getByText(/Перенесіть .*архів/i).last()).toBeVisible();
  await expect(confirm).toBeHidden();

  await menu("Створити копію");
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByLabel("Назва").fill("Глечик новий");
  await page.getByRole("button", { name: "Зберегти" }).click();
  await expect(page.getByText("Зміни збережено")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Глечик новий" })).toBeVisible();
  await menu("Видалити");
  await confirm.getByRole("button", { name: "Видалити" }).click();
  await expect(page.getByText("Товар видалено")).toBeVisible();
  await expect(page).toHaveURL("/products");

  await open(page, `/products/${sold.id}`);
  await menu("Перенести в архів");
  await confirm.getByRole("button", { name: "Перенести" }).click();
  await expect(page.getByText("Товар в архіві")).toBeVisible();
  await catalog(page);
  await expect(card(page, "Глечик")).toHaveCount(0);
  await catalog(page, "?archived=1");
  await expect(card(page, "Глечик")).toBeVisible();
  expect(await shop.salesCount()).toBe(1);
});

test("масові операції: ціна на відсоток і категорія для вибраних товарів", async ({ page, shop }) => {
  await shop.call("POST", "/api/categories", { name: "Сезонне", parentId: "" });
  const [first, second, third] = [
    await shop.product({ name: "Лампа", price: "199,99" }),
    await shop.product({ name: "Плед", price: "500" }),
    await shop.product({ name: "Килим", price: "900" }),
  ];
  await catalog(page);
  await page.getByRole("button", { name: "Обрати кілька" }).click();
  for (const name of ["Лампа", "Плед"]) await page.getByRole("checkbox", { name: `Обрати «${name}»` }).click();
  await expect(page.getByText("Обрано 2 товари")).toBeVisible();

  await page.getByRole("button", { name: "Дії", exact: true }).click();
  await page.getByRole("menuitem", { name: "Змінити ціну на відсоток" }).click();
  await page.getByRole("dialog").getByLabel("На скільки відсотків").fill("-10");
  await page.getByRole("dialog").getByRole("button", { name: "Застосувати" }).click();
  await expect(page.getByText("Зміни збережено")).toBeVisible();
  const price = async (id: string): Promise<number> =>
    Number(
      (await query<{ price: string }>("SELECT sale_price AS price FROM product_variants WHERE id = $1", [id]))[0]!
        .price,
    );
  expect(await Promise.all([first, second, third].map(({ variantId }) => price(variantId)))).toEqual([
    179.99, 450, 900,
  ]);

  await catalog(page);
  await page.getByRole("button", { name: "Обрати кілька" }).click();
  await page.getByRole("button", { name: "Обрати всі" }).click();
  await page.getByRole("button", { name: "Дії", exact: true }).click();
  await page.getByRole("menuitem", { name: "Змінити категорію" }).click();
  await page.getByRole("dialog").getByLabel("Нова категорія").selectOption({ label: "Сезонне" });
  await page.getByRole("dialog").getByRole("button", { name: "Застосувати" }).click();
  await expect(page.getByText("Зміни збережено")).toBeVisible();
  expect(
    (
      await query(
        "SELECT 1 FROM products p JOIN categories c ON c.id = p.category_id WHERE p.tenant_id = $1 AND c.name = 'Сезонне'",
        [shop.tenantId],
      )
    ).length,
  ).toBe(3);
});

test("фото з телефона зменшуються, показуються в каталозі, змінюють порядок і видаляються", async ({ page, shop }) => {
  const product = await shop.product({ name: "Ваза" });
  const photo = (color: string): Promise<Buffer> =>
    sharp({ create: { width: 4032, height: 3024, channels: 3, background: color } })
      .jpeg()
      .toBuffer();
  await open(page, `/products/${product.id}`);
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles([
      { name: "IMG_0001.jpg", mimeType: "image/jpeg", buffer: await photo("#b5452c") },
      { name: "IMG_0002.jpg", mimeType: "image/jpeg", buffer: await photo("#2c5fb5") },
    ]);
  await expect(page.getByRole("button", { name: "Фото 2 з 2" })).toBeVisible();

  const image = page.getByRole("button", { name: "Відкрити фото на весь екран" }).locator("img");
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(200);
  const files = await query<{ id: string }>("SELECT id FROM attachments WHERE product_id = $1 ORDER BY sort_order", [
    product.id,
  ]);
  const response = await shop.http.get(`/api/photos/${files[0]!.id}?size=full`);
  const { width, format } = await sharp(await response.body()).metadata();
  expect({ width, format, cache: response.headers()["cache-control"] }).toEqual({
    width: 1280,
    format: "webp",
    cache: expect.stringContaining("private"),
  });

  await page.getByRole("button", { name: "Фото 2 з 2" }).click();
  await page.getByRole("button", { name: "Відкрити фото на весь екран" }).click();
  await page.getByRole("button", { name: "Зробити головним" }).click();
  await expect
    .poll(
      async () =>
        (
          await query<{ id: string }>("SELECT id FROM attachments WHERE product_id = $1 ORDER BY sort_order", [
            product.id,
          ])
        )[0]!.id,
    )
    .toBe(files[1]!.id);

  await page.getByRole("button", { name: "Видалити", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog", { name: "Видалити це фото?" }))
    .getByRole("button", { name: "Видалити" })
    .click();
  await expect(page.getByText("Фото видалено")).toBeVisible();
  await catalog(page);
  await expect(page.locator("main li img").first()).toBeVisible();
});

test("файл, що лише зветься фотографією, відхилено зрозумілим повідомленням", async ({ page, shop }) => {
  const product = await shop.product({ name: "Ваза" });
  await open(page, `/products/${product.id}`);
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from("<script>alert(1)</script>") });
  await expect(page.getByText("Фото не завантажено")).toBeVisible();
  expect(await query("SELECT 1 FROM attachments WHERE product_id = $1", [product.id])).toHaveLength(0);
});
