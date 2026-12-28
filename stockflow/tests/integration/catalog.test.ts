import { describe, expect, it } from "vitest";
import { productSchema } from "@/lib/schemas/catalog";
import { normalizeSearch } from "@/lib/search";
import { db } from "@/server/db/client";
import { toAppError } from "@/server/errors";
import { findByBarcode, listProducts, searchCatalog } from "@/server/repositories/catalog";
import { listStock } from "@/server/repositories/stock";
import { categoryTree, createCategory, deleteCategory, updateCategory } from "@/server/services/categories";
import { listNotifications } from "@/server/services/notifications";
import { runDailyMaintenance } from "@/server/services/maintenance";
import { bulkProducts, createProduct, duplicateProduct, getProduct, updateProduct } from "@/server/services/products";
import { createSupplier, deleteSupplier } from "@/server/services/suppliers";
import { addProduct, createOrg, inTenant, key, orderPurchase, receive, sell, stockOf } from "./support/factory";

type Ctx = Awaited<ReturnType<typeof createOrg>>;
const create = (ctx: Ctx, values: object) =>
  createProduct(ctx, productSchema.parse({ name: "Футболка", variants: [{ salePrice: "100" }], ...values }), key());
const find = (ctx: Ctx, query: object) =>
  inTenant(ctx, async (tx) =>
    (await listProducts(tx, ctx, { q: "", stock: "all", sort: "name", page: 1, ...query })).items.map((p) => p.name),
  );
/** Помилка в тому вигляді, у якому її отримає користувач. */
const failure = async (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => {
      const { code, message, extra } = toAppError(error);
      return { code, message, fields: extra.fields };
    },
  );

describe("товари", () => {
  it("варіанти мають власні артикули, штрихкоди та залишки", async () => {
    const ctx = await createOrg();
    const { id, variantIds } = await create(ctx, {
      variants: [
        { color: "Чорний", size: "M", sku: "TS-BLK-M", salePrice: "350", purchasePrice: "200", openingQuantity: "4" },
        { color: "Чорний", size: "L", salePrice: "350", purchasePrice: "200", openingQuantity: "2" },
        { color: "Білий", size: "M", salePrice: "330" },
      ],
    });
    const product = await inTenant(ctx, (tx) => getProduct(tx, ctx, id));
    expect(product.variants.map((v) => [v.sku, v.quantity])).toEqual([
      ["TS-BLK-M", "4"],
      [expect.stringMatching(/^SF-\d+$/), "2"],
      [expect.stringMatching(/^SF-\d+$/), "0"],
    ]);
    expect(new Set(product.variants.map((v) => v.sku)).size).toBe(3);
    expect(await stockOf(ctx, variantIds[0]!)).toEqual({ quantity: "4", cost: "800" });
    expect(
      productSchema.safeParse({
        name: "x",
        variants: [
          { salePrice: "1", color: "A" },
          { salePrice: "1", color: "a" },
        ],
      }).success,
    ).toBe(false);
  });

  it("повтор артикула або штрихкоду пояснюється словами, а не кодом помилки", async () => {
    const ctx = await createOrg();
    await create(ctx, { variants: [{ salePrice: "1", sku: "A-1", barcode: "4820000000017" }] });
    expect(await failure(create(ctx, { variants: [{ salePrice: "1", sku: "a-1" }] }))).toMatchObject({
      code: "CONFLICT",
      message: "Товар із таким артикулом уже є.",
      fields: { sku: expect.any(String) },
    });
    expect(await failure(create(ctx, { variants: [{ salePrice: "1", barcode: "4820000000017" }] }))).toMatchObject({
      code: "CONFLICT",
      fields: { barcode: expect.any(String) },
    });
    // Інша організація може мати такі самі коди.
    expect(
      await failure(
        create(await createOrg(), { variants: [{ salePrice: "1", sku: "A-1", barcode: "4820000000017" }] }),
      ),
    ).toBeNull();
  });

  it("подвійне натискання «Зберегти» створює один товар", async () => {
    const ctx = await createOrg();
    const operationKey = key();
    const input = productSchema.parse({ name: "Один", variants: [{ salePrice: "1", openingQuantity: "3" }] });
    const results = await Promise.all(Array.from({ length: 4 }, () => createProduct(ctx, input, operationKey)));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await db().product.count({ where: { tenantId: ctx.tenantId } })).toBe(1);
  });

  it("редагування: варіант із залишком не зникає, з історією архівується, без історії видаляється", async () => {
    const ctx = await createOrg();
    const { id, variantIds } = await create(ctx, {
      variants: [
        { color: "A", salePrice: "10", openingQuantity: "1" },
        { color: "B", salePrice: "10" },
        { color: "C", salePrice: "10" },
      ],
    });
    const [a, b, c] = variantIds as [string, string, string];
    const save = (variants: object[]) => updateProduct(ctx, id, productSchema.parse({ name: "Футболка", variants }));
    await expect(save([{ id: b, color: "B", salePrice: "10" }])).rejects.toMatchObject({ code: "CONFLICT" });
    await sell(ctx, [{ variantId: a, quantity: "1" }], "10");
    await save([
      { id: b, color: "B", salePrice: "15" },
      { color: "D", salePrice: "20", openingQuantity: "2" },
    ]);
    const variants = await db().productVariant.findMany({ where: { productId: id }, orderBy: { color: "asc" } });
    expect(variants.map((v) => [v.color, v.salePrice.toFixed(), v.archivedAt !== null])).toEqual([
      ["A", "10", true],
      ["B", "15", false],
      ["D", "20", false],
    ]);
    expect(variants.some((v) => v.id === c)).toBe(false);
    await expect(
      updateProduct(
        ctx,
        id,
        productSchema.parse({
          name: "Футболка",
          unit: "KG",
          variants: [
            { id: b, color: "B", salePrice: "1" },
            { id: variants[2]!.id, color: "D", salePrice: "1" },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const log = await db().auditLog.findFirst({
      where: { tenantId: ctx.tenantId, action: "product.update" },
      orderBy: { seq: "desc" },
    });
    expect(JSON.stringify(log?.changes)).toContain("salePrice");
  });

  it("копія отримує нові артикули, порожній залишок і не переймає штрихкод", async () => {
    const ctx = await createOrg();
    const { id } = await create(ctx, {
      variants: [{ salePrice: "10", barcode: "4820000000017", openingQuantity: "5" }],
    });
    const copy = await duplicateProduct(ctx, id, key());
    const product = await inTenant(ctx, (tx) => getProduct(tx, ctx, copy.id));
    expect(product).toMatchObject({ name: "Футболка (копія)" });
    expect(product.variants[0]).toMatchObject({ barcode: null, quantity: "0", salePrice: "10" });
  });

  it("масові дії та видалення з перевіркою залежностей", async () => {
    const ctx = await createOrg();
    const category = await createCategory(ctx, { name: "Одяг", parentId: null });
    const a = await addProduct(ctx, { name: "А", price: "100", quantity: "1" });
    const b = await addProduct(ctx, { name: "Б", price: "33.33" });
    const ids = [a.id, b.id];
    await bulkProducts(ctx, { action: "category", ids, categoryId: category.id });
    await bulkProducts(ctx, { action: "price", ids, percent: "10" });
    await bulkProducts(ctx, { action: "minStock", ids, minStock: "3" });
    const variants = await db().productVariant.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { salePrice: "desc" },
    });
    expect(variants.map((v) => [v.salePrice.toFixed(), v.minStock.toFixed()])).toEqual([
      ["110", "3"],
      ["36.66", "3"],
    ]);
    expect(await find(ctx, { category: category.id })).toEqual(["А", "Б"]);
    await expect(bulkProducts(ctx, { action: "archive", ids })).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("«А» (1"),
    });
    await expect(bulkProducts(ctx, { action: "delete", ids })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db().product.count({ where: { tenantId: ctx.tenantId, archivedAt: null } })).toBe(2);
    await bulkProducts(ctx, { action: "delete", ids: [b.id] });
    await sell(ctx, [{ variantId: a.variantId, quantity: "1" }], "110");
    await bulkProducts(ctx, { action: "archive", ids: [a.id] });
    expect(await find(ctx, {})).toEqual([]);
    expect(await find(ctx, { archived: "1" })).toEqual(["А"]);
    await bulkProducts(ctx, { action: "restore", ids: [a.id] });
    expect(await find(ctx, {})).toEqual(["А"]);
  });
});

describe("пошук", () => {
  it("знаходить за назвою, артикулом, штрихкодом, варіантом, категорією та постачальником", async () => {
    const ctx = await createOrg();
    const category = await createCategory(ctx, { name: "Ґаджети", parentId: null });
    const supplier = await createSupplier(ctx, {
      name: "Їжачок ЛТД",
      contactName: null,
      phone: null,
      email: null,
      address: null,
      currency: "UAH",
      notes: null,
    });
    await create(ctx, {
      name: "М’яч «Динамо»",
      categoryId: category.id,
      supplierId: supplier.id,
      variants: [{ salePrice: "1", sku: "BALL-5", barcode: "036000291452", color: "Синій", size: "5" }],
    });
    await create(ctx, { name: "Шапка", variants: [{ salePrice: "1", sku: "HAT-100%" }] });
    for (const q of [
      "М'ЯЧ",
      "мʼяч динамо",
      "динамо м'яч",
      "ball-5",
      "BALL",
      "0036000291452",
      "036000291452",
      "синій",
      "ґаджети",
      "ГАДЖЕТИ",
      "їжачок",
      "  м'яч   5 ",
    ]) {
      expect(await find(ctx, { q }), q).toEqual(["М’яч «Динамо»"]);
      expect(
        (await inTenant(ctx, (tx) => searchCatalog(tx, ctx, q, null, 5))).map((item) => item.product_name),
        q,
      ).toEqual(["М’яч «Динамо»"]);
    }
    expect(await find(ctx, { q: "100%" })).toEqual(["Шапка"]);
    expect(await find(ctx, { q: "_" })).toEqual([]);
    expect(await find(ctx, { q: "'; DROP TABLE products; --" })).toEqual([]);
    // UPC-A і той самий код у форматі EAN-13 є одним товаром: сканери повертають обидва варіанти.
    expect((await inTenant(ctx, (tx) => findByBarcode(tx, ctx, "0036000291452", null)))?.sku).toBe("BALL-5");
    expect((await inTenant(ctx, (tx) => findByBarcode(tx, ctx, "ball-5", null)))?.sku).toBe("BALL-5");
    await updateCategory(ctx, category.id, { name: "Спорт", parentId: null });
    expect(await find(ctx, { q: "спорт" })).toHaveLength(1);
    expect(await find(ctx, { q: "ґаджети" })).toHaveLength(0);
  });

  it("нормалізація тексту в базі та в застосунку однакова", async () => {
    const samples = [
      "М’яч",
      "ҐУДЗИК",
      "Їжак і Ёлка",
      "ЄВРО-2000",
      "кав'ярня",
      "Café Ñandú",
      "  зайві   пробіли\t",
      "ПІД`ЇЗД",
      "straße",
      "İstanbul",
      "№5 «Лапки»",
      "ʼапостроф",
      "ß",
      "ÆØÅ",
      "ы э ъ ё",
      "😀 емодзі",
      "O‘zbek",
    ];
    const rows = await db().$queryRaw<
      { value: string; normalized: string }[]
    >`SELECT value, sf_normalize(value) AS normalized FROM unnest(${samples}::text[]) AS value`;
    expect(Object.fromEntries(rows.map((row) => [row.value, row.normalized]))).toEqual(
      Object.fromEntries(samples.map((value) => [value, normalizeSearch(value)])),
    );
  });

  it("фільтри за залишком, сортування та сторінки рахує база", async () => {
    const ctx = await createOrg();
    for (const [name, price, quantity, minStock] of [
      ["А", "30", "10", "2"],
      ["Б", "10", "2", "5"],
      ["В", "20", null, "0"],
      ["Ґ", "40", "1", "0"],
      ["Є", "50", "7", "0"],
      ["І", "60", "8", "0"],
    ] as const)
      await addProduct(ctx, { name, price, quantity, minStock });
    expect(await find(ctx, {})).toEqual(["А", "Б", "В", "Ґ", "Є", "І"]);
    expect(await find(ctx, { stock: "low" })).toEqual(["Б"]);
    expect(await find(ctx, { stock: "out" })).toEqual(["В"]);
    expect(await find(ctx, { stock: "in" })).toHaveLength(5);
    expect(await find(ctx, { sort: "price" })).toEqual(["Б", "В", "А", "Ґ", "Є", "І"]);
    expect(await find(ctx, { sort: "quantityDesc" })).toEqual(["А", "І", "Є", "Б", "Ґ", "В"]);
    const second = await inTenant(ctx, (tx) =>
      listProducts(tx, ctx, { q: "", stock: "all", sort: "name", page: 2 }, 4),
    );
    expect([second.total, second.items.map((p) => p.name)]).toEqual([6, ["Є", "І"]]);
  });
});

describe("категорії та постачальники", () => {
  it("підкатегорії, перенесення товарів і захист від циклів", async () => {
    const ctx = await createOrg();
    const parent = await createCategory(ctx, { name: "Одяг", parentId: null });
    const child = await createCategory(ctx, { name: "Шапки", parentId: parent.id });
    expect(await failure(createCategory(ctx, { name: "одяг", parentId: null }))).toMatchObject({
      code: "CONFLICT",
      message: "Категорія з такою назвою вже є.",
    });
    await expect(createCategory(ctx, { name: "Глибше", parentId: child.id })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(updateCategory(ctx, parent.id, { name: "Одяг", parentId: child.id })).rejects.toBeTruthy();
    await addProduct(ctx, { name: "Кепка", categoryId: child.id });
    expect(await find(ctx, { category: parent.id })).toEqual(["Кепка"]);
    const tree = await inTenant(ctx, (tx) => categoryTree(tx, ctx));
    expect(tree).toMatchObject([{ name: "Одяг", children: [{ name: "Шапки" }] }]);
    await expect(deleteCategory(ctx, child.id)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("постачальника з історією видалити не можна", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx);
    const purchase = await orderPurchase(ctx, { items: [{ variantId, quantity: "1", unitPrice: "1" }] });
    await expect(deleteSupplier(ctx, purchase.supplier.id)).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("сповіщення", () => {
  const list = async (ctx: Ctx, type: string) =>
    (await listNotifications(ctx, 1, "all")).items.filter((n) => n.type === type);

  it("низький і нульовий залишок: одне сповіщення на проблему, після поповнення закривається", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { name: "Чашка", quantity: "5", minStock: "3" });
    expect(await list(ctx, "LOW_STOCK")).toHaveLength(0);
    for (let i = 0; i < 3; i++) await sell(ctx, [{ variantId, quantity: "1" }], "100");
    expect(await list(ctx, "LOW_STOCK")).toHaveLength(1);
    await sell(ctx, [{ variantId, quantity: "2" }], "200");
    expect(await list(ctx, "OUT_OF_STOCK")).toHaveLength(1);
    expect((await list(ctx, "LOW_STOCK"))[0]!.resolved_at).not.toBeNull();
    const purchase = await orderPurchase(ctx, { items: [{ variantId, quantity: "10", unitPrice: "1" }] });
    await receive(ctx, purchase.id);
    expect((await list(ctx, "OUT_OF_STOCK"))[0]!.resolved_at).not.toBeNull();
    await sell(ctx, [{ variantId, quantity: "8" }], "800");
    expect(await list(ctx, "LOW_STOCK")).toHaveLength(2);
  });

  it("товар, що довго не продається, і щоденне обслуговування без повторного запуску", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, { name: "Забутий", quantity: "5" });
    await db().settings.update({ where: { tenantId: ctx.tenantId }, data: { slowMovingDays: 30 } });
    expect(await runDailyMaintenance(ctx)).toBe(true);
    expect(await list(ctx, "SLOW_MOVING")).toHaveLength(0);
    // Журнал незмінний навіть для власника бази, тому «старіння» руху можливе лише з вимкненим захистом.
    await db().$transaction([
      db().$executeRaw`SET LOCAL session_replication_role = replica`,
      db()
        .$executeRaw`UPDATE stock_movements SET occurred_at = now() - interval '45 days' WHERE variant_id = ${variantId}::uuid`,
    ]);
    expect(await runDailyMaintenance(ctx)).toBe(false);
    await db().settings.update({ where: { tenantId: ctx.tenantId }, data: { lastMaintenanceAt: null } });
    const runs = await Promise.all([runDailyMaintenance(ctx), runDailyMaintenance(ctx), runDailyMaintenance(ctx)]);
    expect(runs.filter(Boolean)).toHaveLength(1);
    expect(await list(ctx, "SLOW_MOVING")).toEqual([
      expect.objectContaining({ body: expect.stringMatching(/^Забутий: 45\sднів без продажів, на складі 5\sшт\.$/) }),
    ]);
    await sell(ctx, [{ variantId, quantity: "1" }], "100");
    expect((await list(ctx, "SLOW_MOVING"))[0]!.resolved_at).not.toBeNull();
  });

  const addMany = async (ctx: Ctx, count: number): Promise<string[]> => {
    const ids: string[] = [];
    for (let i = 1; i <= count; i++)
      ids.push((await addProduct(ctx, { name: `Товар ${i}`, quantity: "2", minStock: "1" })).variantId);
    return ids;
  };
  const one = (variantId: string) => ({ variantId, quantity: "1" });

  it("один чек вичерпав багато товарів: по одному сповіщенню на вид проблеми", async () => {
    const ctx = await createOrg();
    const ids = await addMany(ctx, 7);
    await sell(ctx, ids.map(one), "700");
    expect(await list(ctx, "LOW_STOCK")).toEqual([
      expect.objectContaining({
        title: "Закінчуються товари",
        body: expect.stringMatching(/^Товар 1, Товар 2, Товар 3 і ще 4\sпозиції\.$/),
        link: "/stock?stock=low",
      }),
    ]);
    // Наступний продаж одного з них сповіщає вже саме про нього.
    await sell(ctx, [one(ids[4]!)], "100");
    expect(await list(ctx, "OUT_OF_STOCK")).toEqual([
      expect.objectContaining({ title: "Товар закінчився", body: expect.stringMatching(/^Товар 5: залишок 0\sшт\.$/) }),
    ]);
  });

  it("багато залежаних товарів: одне сповіщення, а весь перелік показує фільтр складу", async () => {
    const ctx = await createOrg();
    const ids = await addMany(ctx, 7);
    const nextDay = async () => {
      await db().settings.update({
        where: { tenantId: ctx.tenantId },
        data: { slowMovingDays: 30, lastMaintenanceAt: null },
      });
      expect(await runDailyMaintenance(ctx)).toBe(true);
    };
    const age = () =>
      db().$transaction([
        db().$executeRaw`SET LOCAL session_replication_role = replica`,
        ...ids.map(
          (id, i) =>
            db()
              .$executeRaw`UPDATE stock_movements SET occurred_at = now() - make_interval(days => ${41 + i}::int) WHERE variant_id = ${id}::uuid`,
        ),
      ]);
    const slow = async () => {
      const { items } = await inTenant(ctx, (tx) =>
        listStock(
          tx,
          { ...ctx, settings: { ...ctx.settings, slowMovingDays: 30 } },
          { q: "", stock: "slow", sort: "name", page: 1 },
        ),
      );
      return items.map((item) => [item.product_name, item.idle_days]);
    };

    await age();
    await nextDay();
    await nextDay();
    expect(await list(ctx, "SLOW_MOVING")).toEqual([
      expect.objectContaining({
        title: "Товари довго не продаються",
        body: expect.stringMatching(/^Найдовше без продажів: Товар 7, Товар 6, Товар 5 і ще 4\sпозиції\.$/),
        resolved_at: null,
      }),
    ]);
    expect(await slow()).toEqual(ids.map((_, i) => [`Товар ${i + 1}`, 41 + i]));

    // Два товари продано: лишилося п'ять, тож про кожен є окреме сповіщення, а спільне закрите.
    await sell(ctx, [one(ids[0]!), one(ids[1]!)], "200");
    expect((await slow()).map(([name]) => name)).toEqual(["Товар 3", "Товар 4", "Товар 5", "Товар 6", "Товар 7"]);
    await nextDay();
    const separate = await list(ctx, "SLOW_MOVING");
    expect(separate.filter((n) => n.resolved_at === null)).toHaveLength(5);
    expect(separate.filter((n) => n.title === "Товари довго не продаються" && n.resolved_at !== null)).toHaveLength(1);

    // Залежаних знову багато: окремі сповіщення поступаються спільному, а не дублюють його.
    await age();
    await nextDay();
    const active = (await list(ctx, "SLOW_MOVING")).filter((n) => n.resolved_at === null);
    expect(active.map((n) => n.title)).toEqual(["Товари довго не продаються"]);
  });
});
