import type { ElementHandle, Page } from "@playwright/test";
import { expect, open, test } from "./support/fixtures";
import { type Shop, query } from "./support/shop";

const pick = async (page: Page, name: string): Promise<void> => {
  await page.getByRole("combobox", { name: "Знайти товар і додати" }).fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).click();
};
const quantity = (page: Page, name: string) => page.getByRole("textbox", { name: `Кількість: ${name}` });
const enter = async (page: Page, name: string, value: string): Promise<void> => {
  await quantity(page, name).fill(value);
  await expect(quantity(page, name)).toHaveValue(value);
};
const movements = (shop: Shop) =>
  query<{
    type: string;
    quantity: string;
    before: string;
    after: string;
    reason: string | null;
    user_name: string | null;
  }>(
    `SELECT m.type, m.quantity, m.quantity_before AS before, m.quantity_after AS after, m.reason, u.name AS user_name
     FROM stock_movements m LEFT JOIN users u ON u.id = m.user_id WHERE m.tenant_id = $1 ORDER BY m.occurred_at DESC, m.id DESC`,
    [shop.tenantId],
  );

test("списання потребує причини, не перевищує залишок і лишає слід у журналі", async ({ page, shop }) => {
  const product = await shop.product({ name: "Склянка", quantity: "5" });
  await open(page, "/stock/operation?type=WRITE_OFF");
  await pick(page, "Склянка");
  await enter(page, "Склянка", "9");
  await page.getByRole("button", { name: "Списати", exact: true }).last().click();
  await expect(page.getByText(/Вкажіть причину/)).toBeVisible();
  await page.getByLabel("Причина списання").fill("Розбилася при перевезенні");
  await page.getByRole("button", { name: "Списати", exact: true }).last().click();
  await expect(page.getByText(/лише 5|Доступно 5|є 5/i).first()).toBeVisible();
  expect(await shop.stock(product)).toBe(5);

  await enter(page, "Склянка", "2");
  await page.getByRole("button", { name: "Списати", exact: true }).last().click();
  await expect(page.getByText(/Товар списано/)).toBeVisible();
  expect(await shop.stock(product)).toBe(3);
  const [last] = await movements(shop);
  expect(last).toMatchObject({ type: "WRITE_OFF", reason: "Розбилася при перевезенні", user_name: "Олена Власник" });
  expect([last!.quantity, last!.before, last!.after].map(Number)).toEqual([-2, 5, 3]);
  await open(page, "/stock/movements");
  await expect(page.getByText("Розбилася при перевезенні").filter({ visible: true }).first()).toBeVisible();
});

test("коригування: вводимо фактичну кількість, різницю рахує застосунок", async ({ page, shop }) => {
  const product = await shop.product({ name: "Склянка", quantity: "5" });
  await open(page, "/stock/operation?type=ADJUSTMENT");
  await pick(page, "Склянка");
  await enter(page, "Склянка", "7");
  await expect(page.getByText(/різниця \+2/)).toBeVisible();
  await page.getByLabel("Причина коригування").fill("Помилка в накладній");
  await page.getByRole("button", { name: "Виправити залишки" }).click();
  await expect(page.getByText(/Залишки виправлено/)).toBeVisible();
  expect(await shop.stock(product)).toBe(7);
});

test("поле кількості не забирає фокус, коли людина вже перейшла в інше поле", async ({ page, shop }) => {
  await shop.product({ name: "Склянка", quantity: "5" });
  await open(page, "/stock/operation?type=ADJUSTMENT");
  await pick(page, "Склянка");
  const reason = page.getByLabel("Причина коригування");
  await quantity(page, "Склянка").evaluate(
    async (input: HTMLInputElement, next) => {
      input.focus();
      next!.focus();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    },
    (await reason.elementHandle()) as ElementHandle<HTMLElement>,
  );
  await expect(reason).toBeFocused();
  await enter(page, "Склянка", "7");
  await reason.click();
  await quantity(page, "Склянка").click();
  await page.waitForTimeout(100);
  await page.keyboard.type("8");
  await expect(quantity(page, "Склянка"), "набране замінює старе число").toHaveValue("8");
});

test("надходження зі своєю собівартістю змінює середню, а переміщення між складами ні", async ({ page, shop }) => {
  const product = await shop.product({ name: "Склянка", quantity: "10", cost: "60" });
  const second = (await shop.call("POST", "/api/warehouses", { name: "Ринок", address: "" })).id;
  await open(page, "/stock/operation?type=RECEIPT");
  await pick(page, "Склянка");
  await enter(page, "Склянка", "5");
  await page.getByLabel("Собівартість одиниці, ₴").fill("90");
  await page.getByRole("button", { name: "Знайдено на складі" }).click();
  await page.getByRole("button", { name: "Провести надходження" }).click();
  await expect(page.getByText(/Надходження проведено/)).toBeVisible();
  await expect(page).toHaveURL("/stock");

  await open(page, "/stock/operation?type=TRANSFER");
  await page.getByLabel("Куди").selectOption({ label: "Ринок" });
  await pick(page, "Склянка");
  await enter(page, "Склянка", "4");
  await page.getByRole("button", { name: "Перемістити", exact: true }).last().dblclick();
  await expect(page.getByText(/Товар переміщено/)).toBeVisible();
  const balances = await query<{ warehouse_id: string; quantity: string; total_cost: string }>(
    "SELECT warehouse_id, quantity, total_cost FROM stock_balances WHERE variant_id = $1",
    [product.variantId],
  );
  // (10 × 60 + 5 × 90) / 15 = 70 за одиницю
  expect(
    Object.fromEntries(balances.map((row) => [row.warehouse_id, [Number(row.quantity), Number(row.total_cost)]])),
  ).toEqual({ [shop.warehouseId]: [11, 770], [second]: [4, 280] });
  expect(
    (await movements(shop)).filter(({ type }) => type === "TRANSFER"),
    "подвійне натискання не дублює переміщення",
  ).toHaveLength(2);
});

test("інвентаризація: залишки змінюються лише після підтвердження підсумку", async ({ page, shop }) => {
  const [cup, bowl] = [
    await shop.product({ name: "Склянка", quantity: "10", cost: "60" }),
    await shop.product({ name: "Миска", quantity: "4", cost: "100" }),
  ];
  await shop.product({ name: "Не рахована", quantity: "7" });
  await open(page, "/inventory");
  await page.getByRole("button", { name: "Почати інвентаризацію" }).first().click();
  await page.getByRole("button", { name: "Почати", exact: true }).click();
  await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: /Миска: збігається з обліком/ }).click();
  await page.locator("ul > li button").filter({ hasText: "Склянка" }).first().click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Фактична кількість" }).fill("8");
  await page.getByRole("dialog").getByRole("button", { name: "Записати" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  // Продаж посеред підрахунку: різниця рахується від залишку на момент підрахунку цього товару.
  await expect
    .poll(
      async () =>
        (
          await query(
            "SELECT 1 FROM inventory_items i JOIN inventory_counts c ON c.id = i.count_id WHERE c.tenant_id = $1 AND i.counted_quantity IS NOT NULL",
            [shop.tenantId],
          )
        ).length,
    )
    .toBe(2);
  await shop.sell(cup, "1");
  expect(await shop.stock(cup), "підрахунок сам не змінює залишків").toBe(9);

  await page.getByRole("link", { name: "Підсумок" }).click();
  await expect(page.getByText("Фінансова різниця").filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator("main").getByText("120 ₴").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Застосувати" }).dblclick();
  await expect(page).toHaveURL(/\/inventory\/[0-9a-f-]{36}$/);
  expect(await shop.stock(cup)).toBe(7);
  expect(await shop.stock(bowl)).toBe(4);
  expect((await movements(shop)).filter(({ type }) => type === "INVENTORY")).toHaveLength(1);
  await open(page, "/inventory");
  await expect(page.getByText("ІН-0001").filter({ visible: true }).first()).toBeVisible();
});
