import { today } from "../../support/dates";
import { test as base } from "./fixtures";
import { Shop, query } from "./shop";

/** Закупівельні ціни товарів крамниці: такими їх показує сторінка або передає сервер. */
export const PURCHASE_PRICES = /481[.,]37|987(\s|&nbsp;)?654[.,]32/;

interface Filled {
  shop: Shop;
  paths: string[];
}

/** Нова крамниця з даними кожного виду та адреси всіх її сторінок. */
export async function fill(): Promise<Filled> {
  const shop = await Shop.create();
  // Довгі підписи, які справді трапляються: прізвище через дефіс, артикул без пробілів, два телефони в одному полі.
  await shop.call("PUT", "/api/profile", { name: "Олександра-Вікторія Перепелиця-Задунайська" });
  // Другий склад: лише з ним на касі та в операціях з'являється вибір складу.
  const second = await shop.warehouse("Магазин на вулиці Великій Васильківській, другий поверх");
  const category = (await shop.call("POST", "/api/categories", { name: "Посуд і кухонне приладдя", parentId: "" })).id;
  const supplierId = (
    await shop.call("POST", "/api/suppliers", {
      name: "Гончарна майстерня «Полтавський глечик»",
      contactName: "Олексій",
      phone: "+380 67 123 45 67, +380 50 765 43 21",
      email: "zamovlennia.poltavskyi.hlechyk@honcharna-maisternia.example.com",
      address: "Полтавська область, село Опішня, вулиця Ярмаркова, 14",
      currency: "UAH",
      notes: "",
    })
  ).id;
  const jug = await shop.product({
    name: "Глечик керамічний ручної роботи з дуже довгою назвою для перевірки перенесення",
    categoryId: category,
    price: "1249,50",
    cost: "481,37",
    quantity: "7",
    barcode: "4820000000017",
    sku: "KERAMIKAHLECHYKSYNIIPOLTAVA20260001",
    storageLocation: "Стелаж 12, полиця Б-3, коробка 45",
  });
  const low = await shop.product({ name: "Чашка", minStock: "5", quantity: "2" });
  // Суми в десятки мільйонів із копійками: на вузькому екрані вони не мають ламати назв поруч.
  const kiln = await shop.product({
    name: "Випалювальна піч",
    categoryId: category,
    price: "1234567,89",
    cost: "987654,32",
    quantity: "24",
  });
  const item = { variantId: jug.variantId, quantity: "5", unitPrice: "480" };
  const order = {
    supplierId,
    warehouseId: shop.warehouseId,
    orderDate: today(),
    expectedDate: "",
    currency: "USD",
    exchangeRate: "41,50",
    allocationMethod: "BY_VALUE",
    comment: "Терміново",
    items: [item, { variantId: kiln.variantId, quantity: "12", unitPrice: "23456,78" }],
    costs: [{ type: "SHIPPING", amount: "35", currency: "UAH", exchangeRate: "1", comment: "" }],
    place: true,
  };
  const purchase = (await shop.call("POST", "/api/purchases", order)).id;
  const partlyReceived = async (quantity: string): Promise<string> => {
    const { id } = await shop.call("POST", "/api/purchases", order);
    const [line] = await query<{ id: string }>(
      "SELECT id FROM purchase_items WHERE purchase_id = $1 AND variant_id = $2",
      [id, kiln.variantId],
    );
    await shop.call("POST", `/api/purchases/${id}/receive`, {
      warehouseId: shop.warehouseId,
      comment: "",
      items: [{ itemId: line!.id, quantity }],
    });
    return id;
  };
  const received = await partlyReceived("8");
  // Завершена з недопоставкою: доставка недоотриманого стає витратою, яка веде назад до закупівлі.
  await shop.call("POST", `/api/purchases/${await partlyReceived("1")}/close`, {});
  const sale = ((await (await shop.sell(jug, "2", "2499")).json()) as { id: string }).id;
  await shop.sell(low);
  const large = ((await (await shop.sell(kiln, "12", "14814814.68")).json()) as { id: string }).id;
  const [sold] = await query<{ id: string }>("SELECT id FROM sale_items WHERE sale_id = $1", [large]);
  await shop.call("POST", `/api/sales/${large}/returns`, {
    reason: "DAMAGED",
    comment: "Тріснула під час перевезення",
    items: [{ saleItemId: sold!.id, quantity: "2", condition: "DAMAGED" }],
    refunds: [{ method: "CASHLESS", amount: "2469135.78" }],
    exchange: null,
  });
  // Рахунок на сотні мільйонів: стільки цифр мають вміщати підсумки, осі графіків і картки звітів.
  const tunnel = await shop.product({
    name: "Тунельна піч",
    price: "12345678,90",
    cost: "9876543,21",
    quantity: "30",
  });
  await shop.sell(tunnel, "24", "296296293.60");
  await shop.call("POST", "/api/stock/operations", {
    type: "TRANSFER",
    warehouseId: shop.warehouseId,
    toWarehouseId: second,
    reason: "Перенесли до магазину перед святами",
    items: [{ variantId: kiln.variantId, quantity: "2", unitCost: "" }],
  });
  const bank = await shop.call("POST", "/api/expense-categories", {
    name: "Комісія за еквайринг і розрахунково-касове обслуговування",
    isOperating: true,
  });
  const [rent] = await query<{ id: string }>(
    "SELECT id FROM expense_categories WHERE tenant_id = $1 AND key = 'RENT'",
    [shop.tenantId],
  );
  for (const [categoryId, description, amount] of [
    [rent!.id, "Приміщення майстерні за рік", "3456789.12"],
    [bank.id, "Щомісячна оплата за договором № 1234567890/2026", "98765.43"],
  ]) {
    await shop.call("POST", "/api/expenses", {
      categoryId,
      supplierId: "",
      description,
      amount,
      currency: "UAH",
      exchangeRate: "1",
      expenseDate: today(),
      payment: null,
    });
  }
  const inventory = (
    await shop.call("POST", "/api/inventory", { warehouseId: shop.warehouseId, categoryId: "", comment: "" })
  ).id;
  await shop.call("POST", `/api/inventory/${inventory}/items`, { variantId: jug.variantId, quantity: "4" });
  await shop.employee("MANAGER");
  const paths = [
    "/",
    "/products",
    `/products/${jug.id}`,
    `/products/${jug.id}/edit`,
    "/products/new",
    "/products/categories",
    "/sale",
    "/sales",
    `/sales/${sale}`,
    `/sales/${sale}/return`,
    `/sales/${large}`,
    "/returns",
    "/stock",
    "/stock/movements",
    "/stock/operation?type=WRITE_OFF",
    "/inventory",
    `/inventory/${inventory}`,
    `/inventory/${inventory}/review`,
    "/purchases",
    "/purchases/new",
    `/purchases/${purchase}`,
    `/purchases/${purchase}/edit`,
    `/purchases/${purchase}/receive`,
    `/purchases/${received}`,
    "/suppliers",
    `/suppliers/${supplierId}`,
    "/calculator",
    "/finance",
    "/expenses",
    "/expenses/categories",
    "/reports",
    "/reports/categories",
    "/data",
    "/data/import",
    "/notifications",
    "/more",
    "/settings",
    "/settings/organization",
    "/settings/warehouses",
    "/settings/rates",
    "/settings/costing",
    "/settings/notifications",
    "/settings/users",
    "/settings/roles",
    "/settings/audit",
    "/settings/integrity",
    "/settings/profile",
    "/settings/install",
  ];
  return { shop, paths };
}

/** Одна крамниця на весь процес. Тести її лише читають: хто щось змінює, бере власну через fill(). */
export const test = base.extend<object, { filled: Filled }>({
  filled: [
    async ({}, provide) => {
      const filled = await fill();
      await provide(filled);
      await filled.shop.http.dispose();
    },
    { scope: "worker" },
  ],
  storageState: async ({ filled }, provide) => provide(await filled.shop.http.storageState()),
});
