import { today } from "../../support/dates";
import { test as base } from "./fixtures";
import { Shop, query } from "./shop";

/** Одна крамниця з даними кожного виду на весь процес: сторінки її лише читають. */
export const test = base.extend<object, { filled: { shop: Shop; paths: string[] } }>({
  filled: [
    async ({}, provide) => {
      const shop = await Shop.create();
      // Другий склад: лише з ним на касі та в операціях з'являється вибір складу.
      await shop.call("POST", "/api/warehouses", { name: "Магазин на Подолі", address: "" });
      const category = (await shop.call("POST", "/api/categories", { name: "Посуд і кухонне приладдя", parentId: "" }))
        .id;
      const supplierId = (
        await shop.call("POST", "/api/suppliers", {
          name: "Гончарна майстерня «Полтавський глечик»",
          contactName: "Олексій",
          phone: "+380 67 123 45 67",
          email: "",
          address: "",
          currency: "UAH",
          notes: "",
        })
      ).id;
      const jug = await shop.product({
        name: "Глечик керамічний ручної роботи з дуже довгою назвою для перевірки перенесення",
        categoryId: category,
        price: "1249,50",
        cost: "480",
        quantity: "7",
        barcode: "4820000000017",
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
      const received = (await shop.call("POST", "/api/purchases", order)).id;
      const [line] = await query<{ id: string }>(
        "SELECT id FROM purchase_items WHERE purchase_id = $1 AND variant_id = $2",
        [received, kiln.variantId],
      );
      await shop.call("POST", `/api/purchases/${received}/receive`, {
        warehouseId: shop.warehouseId,
        comment: "",
        items: [{ itemId: line!.id, quantity: "8" }],
      });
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
      const [rent] = await query<{ id: string }>(
        "SELECT id FROM expense_categories WHERE tenant_id = $1 AND key = 'RENT'",
        [shop.tenantId],
      );
      await shop.call("POST", "/api/expenses", {
        categoryId: rent!.id,
        supplierId: "",
        description: "Приміщення майстерні за рік",
        amount: "3456789.12",
        currency: "UAH",
        exchangeRate: "1",
        expenseDate: today(),
        payment: null,
      });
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
      await provide({ shop, paths });
      await shop.http.dispose();
    },
    { scope: "worker" },
  ],
  storageState: async ({ filled }, provide) => provide(await filled.shop.http.storageState()),
});
