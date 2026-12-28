import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { readSheet } from "read-excel-file/node";
import { expect, open, test } from "./support/fixtures";
import { query } from "./support/shop";

const HEADER = "Назва;Артикул;Штрихкод;Категорія;Колір;Закупівельна ціна;Ціна продажу;Кількість";

async function upload(page: Page, rows: string[], header = HEADER): Promise<void> {
  await open(page, "/data/import");
  await page.getByLabel("Файл із товарами").setInputFiles({
    name: "товари.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`\ufeff${[header, ...rows].join("\r\n")}\r\n`),
  });
  await expect(page.getByText("Поля з файлу")).toBeVisible();
}
const check = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Перевірити" }).click();
  await expect(page.getByText("Що зміниться")).toBeVisible();
};

test("імпорт: попередній перегляд, помилки й дублікати видно до запису, а запис один", async ({ page, shop }) => {
  const existing = await shop.product({ name: "Дошка обробна", sku: "BOARD-1", price: "300" });
  await upload(page, [
    "Термос;TER-1;4820000000017;Кухня;Чорний;210,50;449;12",
    "Термос;TER-2;;Кухня;Білий;210,50;449;8",
    "Дошка обробна;BOARD-1;;;;;399;",
    "Помилкова ціна;ERR-1;;;;абв;10;1",
    ";ERR-2;;;;5;10;1",
  ]);
  await check(page);
  const counts = page.locator("section").filter({ hasText: "Що зміниться" });
  await expect(counts.getByText("буде додано")).toBeVisible();
  await expect(counts.getByText(/з помилками/)).toBeVisible();
  expect(
    await query("SELECT 1 FROM products WHERE tenant_id = $1", [shop.tenantId]),
    "перегляд нічого не записує",
  ).toHaveLength(1);

  await page
    .getByRole("button", { name: /^Завантажити/ })
    .last()
    .dblclick();
  await expect(page.getByText("Товари завантажено")).toBeVisible();
  const variants = await query<{ name: string; sku: string; sale_price: string; quantity: string | null }>(
    `SELECT p.name, v.sku, v.sale_price, b.quantity FROM product_variants v JOIN products p ON p.id = v.product_id
     LEFT JOIN stock_balances b ON b.variant_id = v.id WHERE v.tenant_id = $1 ORDER BY v.sku`,
    [shop.tenantId],
  );
  expect(variants.map((row) => [row.name, row.sku, Number(row.sale_price), Number(row.quantity ?? 0)])).toEqual([
    ["Дошка обробна", "BOARD-1", 300, 10],
    ["Термос", "TER-1", 449, 12],
    ["Термос", "TER-2", 449, 8],
  ]);
  expect(existing.price).toBe("300");
});

test("імпорт із оновленням змінює ціни лише після явного вибору", async ({ page, shop }) => {
  await shop.product({ name: "Дошка обробна", sku: "BOARD-1", price: "300", quantity: "10" });
  await upload(page, ["Дошка обробна;BOARD-1;;;;;399;"]);
  await check(page);
  await page.getByRole("radio", { name: /Оновити даними/ }).click();
  await expect(page.getByText("399 ₴").or(page.getByText("399")).filter({ visible: true }).first()).toBeVisible();
  await page
    .getByRole("button", { name: /^(Завантажити|Оновити)/ })
    .last()
    .click();
  await expect(page.getByText("Товари завантажено")).toBeVisible();
  const [row] = await query<{ sale_price: string }>("SELECT sale_price FROM product_variants WHERE tenant_id = $1", [
    shop.tenantId,
  ]);
  expect(Number(row!.sale_price)).toBe(399);
});

test("не таблиця і таблиця без назв отримують пояснення", async ({ page, shop }) => {
  await open(page, "/data/import");
  await page.getByLabel("Файл із товарами").setInputFiles({
    name: "звіт.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from("це не Excel"),
  });
  await expect(
    page
      .locator("main")
      .getByRole("alert")
      .or(page.getByRole("status"))
      .or(page.locator("[data-sonner-toast]"))
      .filter({ hasText: /файл/i })
      .first(),
  ).toBeVisible();
  await upload(page, ["5;10"], "Щось;Інше");
  await expect(page.getByText(/Вкажіть, у якому стовпці назва товару/)).toBeVisible();
  expect(await query("SELECT 1 FROM products WHERE tenant_id = $1", [shop.tenantId])).toHaveLength(0);
});

test("експорт відкривається в Excel, числа лишаються числами, а чужа формула текстом", async ({ page, shop }) => {
  const product = await shop.product({ name: "=1+1 чашка", price: "1250,5", quantity: "3" });
  await shop.sell(product, "2", "2501");
  await open(page, "/data");
  const download = async (name: string): Promise<{ file: string; data: Buffer }> => {
    const [event] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: `Завантажити: ${name}` }).click(),
    ]);
    return { file: event.suggestedFilename(), data: readFileSync(await event.path()) };
  };
  await page.getByRole("radio", { name: /CSV/ }).click();
  const csv = await download("Товари");
  const text = csv.data.toString("utf-8");
  expect(csv.file).toMatch(/\.csv$/);
  expect(text.startsWith("\ufeff"), "мітка порядку байтів для Excel").toBe(true);
  expect(text).toContain("'=1+1 чашка");
  expect(text).toContain("1250,50");

  await page.getByRole("radio", { name: /Excel/ }).click();
  for (const name of ["Товари", "Залишки", "Рух товарів", "Продажі", "Закупівлі", "Витрати"]) {
    const { file, data } = await download(name);
    expect(file, name).toMatch(/\.xlsx$/);
    const rows = await readSheet(data);
    expect(rows[0]!.length, name).toBeGreaterThan(3);
    if (name === "Залишки")
      expect(
        rows[1]!.some((cell) => cell === 1),
        "залишок 1 числом",
      ).toBe(true);
    if (name === "Продажі")
      expect(
        rows[1]!.some((cell) => cell === 2501),
        "сума числом",
      ).toBe(true);
  }
});
