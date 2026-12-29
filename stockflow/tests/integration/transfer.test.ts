import { readSheet } from "read-excel-file/node";
import { describe, expect, it } from "vitest";
import { IMPORT_FIELDS, suggestMapping } from "@/lib/domain/product-import";
import type { ExportDataset } from "@/lib/schemas/exports";
import { EXPORT_DATASETS } from "@/lib/schemas/exports";
import { db } from "@/server/db/client";
import { parseTable } from "@/server/files/parse";
import { createCategory } from "@/server/services/categories";
import { exportDataset, importTemplate } from "@/server/services/exports";
import { commitImport, previewImport, uploadImport } from "@/server/services/imports";
import { listRoles, updateRolePermissions } from "@/server/services/users";
import { checkIntegrity } from "@/server/services/settings";
import { today } from "../support/dates";
import {
  addMember,
  addProduct,
  createOrg,
  giveBack,
  inTenant,
  key,
  orderPurchase,
  payPurchase,
  receive,
  sell,
  stockOf,
} from "./support/factory";
import { getSale } from "@/server/services/sales";

type Ctx = Awaited<ReturnType<typeof createOrg>>;
const HEADERS =
  "Назва;Артикул;Штрихкод;Категорія;Підкатегорія;Постачальник;Колір;Розмір;Закупівельна ціна;Ціна продажу;Кількість;Мінімальний залишок";
const csv = (...rows: string[]) => new TextEncoder().encode([HEADERS, ...rows].join("\n"));
const preview = (ctx: Ctx, upload: Awaited<ReturnType<typeof uploadImport>>, filter: "all" | "errors" = "all") =>
  previewImport(ctx, upload.id, { mapping: upload.mapping, filter, page: 1 });

async function load(ctx: Ctx, file: Uint8Array, existing: "skip" | "update" = "skip") {
  const upload = await uploadImport(ctx, file, "товари.csv");
  const { counts } = await preview(ctx, upload);
  return commitImport(
    ctx,
    upload.id,
    {
      existing,
      expected: { created: counts.created, variants: counts.variants, updated: counts.updated, errors: counts.errors },
    },
    key(),
  );
}

const download = async (ctx: Ctx, dataset: ExportDataset, format: "csv" | "xlsx" = "xlsx", query: object = {}) => {
  const response = await exportDataset(ctx, dataset, { format, ...query });
  return { response, bytes: new Uint8Array(await response.arrayBuffer()) };
};

const templateColumns = async (ctx: Ctx): Promise<string[]> =>
  (await readSheet(Buffer.from(await (await importTemplate(ctx)).arrayBuffer())))[0]!.map(String);

describe("імпорт", () => {
  it("показує перегляд, помилки та дублікати до збереження, потім завантажує одним махом", async () => {
    const ctx = await createOrg();
    await addProduct(ctx, { name: "Наявний", sku: "OLD-1", price: "10" });
    const file = csv(
      "Кружка;CUP-1;4820000000017;Посуд;Чашки;Новий постачальник;Біла;;50;120,50;10;2",
      "Кружка;CUP-2;;Посуд;Чашки;;Синя;;50;1 120,50;5;2",
      "Тарілка;PL-1;;Посуд;;;;;30;80;;",
      ";X-1;;;;;;;;10;;",
      "Без ціни;X-2;;;;;;;;;;",
      "Погана кількість;X-3;;;;;;;;10;1,5;",
      "Повтор;CUP-1;;;;;;;;10;;",
      "Наявний;OLD-1;;;;;;;;15;99;",
    );
    const upload = await uploadImport(ctx, file, "товари.csv");
    expect(upload).toMatchObject({
      rowsTotal: 8,
      mapping: {
        name: 0,
        sku: 1,
        barcode: 2,
        category: 3,
        subcategory: 4,
        supplier: 5,
        color: 6,
        size: 7,
        purchasePrice: 8,
        salePrice: 9,
        quantity: 10,
        minStock: 11,
      },
    });
    const view = await preview(ctx, upload);
    expect(view.rows.map((row) => row.action)).toEqual([
      "create",
      "create",
      "create",
      "error",
      "create",
      "error",
      "error",
      "update",
    ]);
    expect(view.rows[7]).toMatchObject({
      changes: [{ field: "salePrice", before: "10", after: "15" }],
      info: [expect.stringContaining("Кількість не зміниться")],
    });
    expect(view.rows[4]!.info[0]).toMatch(/Ціни продажу немає/);
    expect(view.counts).toMatchObject({
      created: 3,
      variants: 4,
      updated: 1,
      errors: 3,
      quantity: 2,
      withoutPrice: 1,
      categories: ["Посуд / Чашки", "Посуд"],
      suppliers: ["Новий постачальник"],
    });
    expect(await db().product.count({ where: { tenantId: ctx.tenantId } })).toBe(1);
    const errors = await preview(ctx, upload, "errors");
    expect(errors.rows.map((row) => row.line)).toEqual([5, 7, 8]);

    const commit = (existing: "skip" | "update", expected = view.counts) =>
      commitImport(ctx, upload.id, { existing, expected }, key());
    await expect(commit("skip", { ...view.counts, created: 99 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await commit("skip")).toMatchObject({
      created: 3,
      variants: 4,
      updated: 0,
      skipped: 1,
      errors: 3,
      stocked: 2,
    });
    const products = await db().product.findMany({
      where: { tenantId: ctx.tenantId },
      include: { variants: true, category: { include: { parent: true } } },
      orderBy: { name: "asc" },
    });
    expect(
      products.map((p) => [p.name, p.variants.length, p.category?.parent?.name ?? p.category?.name ?? null]),
    ).toEqual([
      ["Без ціни", 1, null],
      ["Кружка", 2, "Посуд"],
      ["Наявний", 1, null],
      ["Тарілка", 1, "Посуд"],
    ]);
    const cup = products[1]!.variants.find((variant) => variant.sku === "CUP-2")!;
    expect(cup.salePrice.toFixed()).toBe("1120.5");
    expect(await stockOf(ctx, cup.id)).toEqual({ quantity: "5", cost: "250" });
    expect(products[2]!.variants[0]!.salePrice.toFixed()).toBe("10");
    await expect(commit("skip")).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("оновлює наявні товари лише за явним вибором і ніколи не змінює залишок", async () => {
    const ctx = await createOrg();
    const { variantId } = await addProduct(ctx, {
      name: "Наявний",
      sku: "OLD-1",
      price: "10",
      cost: "5",
      quantity: "7",
    });
    const file = csv("Наявний;OLD-1;;Нова категорія;;;;;6;15;99;4");
    expect(await load(ctx, file, "update")).toMatchObject({ created: 0, updated: 1, categories: 1 });
    const variant = await db().productVariant.findUniqueOrThrow({
      where: { id: variantId },
      include: { product: { include: { category: true } } },
    });
    expect([
      variant.salePrice.toFixed(),
      variant.purchasePrice?.toFixed(),
      variant.minStock.toFixed(),
      variant.product.category?.name,
    ]).toEqual(["15", "6", "4", "Нова категорія"]);
    expect(await stockOf(ctx, variantId)).toEqual({ quantity: "7", cost: "35" });
    await expect(load(ctx, file, "update")).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("оновлює всі поля кількох товарів одразу, а порожні клітинки нічого не стирають", async () => {
    const ctx = await createOrg();
    const columns =
      "Артикул;Штрихкод;Назва;Категорія;Постачальник;Одиниця;Опис;Примітки;Колір;Розмір;Модель;Комплектація;Закупівельна ціна;Валюта закупівлі;Ціна продажу;Валюта продажу;Мінімальний залишок;Вага, кг;Місце зберігання";
    const file = (...rows: string[]) => new TextEncoder().encode([columns, ...rows].join("\n"));
    const full = await addProduct(ctx, { name: "Перший", sku: "A-1" });
    const empty = await addProduct(ctx, {
      name: "Другий",
      sku: "B-1",
      barcode: "4820000000024",
      price: "80",
      cost: "40",
      minStock: "3",
      weightKg: "0.5",
    });
    const upload = await uploadImport(
      ctx,
      file(
        "A-1;4820000000017;Перший;Посуд;Фабрика;кг;Опис;Нотатка;Білий;L;X1;Набір;12,5;USD;700;EUR;4;1,25;Полиця 3",
        "B-1;;Другий;;;;;;;;;;;;95;;;;",
      ),
      "товари.csv",
    );
    expect(Object.keys(upload.mapping)).toHaveLength(19);
    const { counts } = await preview(ctx, upload);
    expect(counts).toMatchObject({ created: 0, updated: 2, errors: 0 });
    expect(
      await commitImport(
        ctx,
        upload.id,
        { existing: "update", expected: { created: 0, variants: 0, updated: 2, errors: 0 } },
        key(),
      ),
    ).toMatchObject({ updated: 2 });
    const read = (id: string) =>
      db().productVariant.findUniqueOrThrow({
        where: { id },
        include: { product: { include: { category: true, supplier: true } } },
      });
    const first = await read(full.variantId);
    expect({
      ...first,
      purchasePrice: first.purchasePrice?.toFixed(),
      salePrice: first.salePrice.toFixed(),
      minStock: first.minStock.toFixed(),
      weightKg: first.weightKg?.toFixed(),
    }).toMatchObject({
      barcode: "4820000000017",
      color: "Білий",
      size: "L",
      model: "X1",
      configuration: "Набір",
      purchasePrice: "12.5",
      purchaseCurrency: "USD",
      salePrice: "700",
      saleCurrency: "EUR",
      minStock: "4",
      weightKg: "1.25",
      storageLocation: "Полиця 3",
      product: {
        unit: "KG",
        description: "Опис",
        notes: "Нотатка",
        category: { name: "Посуд" },
        supplier: { name: "Фабрика" },
      },
    });
    expect(first.searchText).toContain("x1");
    const second = await read(empty.variantId);
    expect([
      second.salePrice.toFixed(),
      second.purchasePrice?.toFixed(),
      second.minStock.toFixed(),
      second.weightKg?.toFixed(),
      second.barcode,
      second.product.unit,
    ]).toEqual(["95", "40", "3", "0.5", "4820000000024", "PCS"]);
  });

  it("чужий файл недоступний навіть колезі, закупівельні ціни без дозволу не читаються", async () => {
    const owner = await createOrg();
    const admin = await addMember(owner, "ADMIN");
    const upload = await uploadImport(owner, csv("А;;;;;;;;50;100;;"), "a.csv");
    await expect(preview(admin, upload)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const own = await uploadImport(admin, csv("Б;;;;;;;;50;100;;"), "b.csv");
    expect(own.mapping).not.toHaveProperty("purchasePrice");
    expect(own.fields.map((field) => field.key)).not.toContain("purchasePrice");
    const view = await previewImport(admin, own.id, {
      mapping: { ...own.mapping, purchasePrice: 8 },
      filter: "all",
      page: 1,
    });
    expect(view.rows[0]!.purchasePrice).toBeNull();
  });

  it("без права на складські операції файл не змінює залишків", async () => {
    const owner = await createOrg();
    const role = (await inTenant(owner, listRoles)).find((item) => item.key === "ADMIN")!;
    await updateRolePermissions(owner, role.id, { permissions: ["data.import", "stock.view"] });
    const member = await addMember(owner, "ADMIN");
    const file = csv("Кружка;CUP-1;;;;;;;;100;7;");
    const upload = await uploadImport(member, file, "a.csv");
    expect(upload.fields.map((field) => field.key)).not.toContain("quantity");
    // Стовпець, указаний прямим запитом, теж не береться до уваги.
    const view = await previewImport(member, upload.id, {
      mapping: { ...upload.mapping, quantity: 10 },
      filter: "all",
      page: 1,
    });
    expect(view.rows[0]!.quantity).toBeNull();
    expect(await load(member, file)).toMatchObject({ created: 1, errors: 0 });
    expect(await db().stockMovement.count({ where: { tenantId: owner.tenantId } })).toBe(0);
    const columns = await templateColumns(member);
    expect(columns).toContain("Ціна продажу");
    expect(columns).not.toContain("Кількість");
    expect(columns).not.toContain("Закупівельна ціна");
  });

  it("3000 рядків завантажуються однією транзакцією за секунди", async () => {
    const ctx = await createOrg();
    const rows = Array.from({ length: 3000 }, (_, i) =>
      `Товар ${Math.floor(i / 3)};SKU-${i};;Категорія ${i % 3 === 0 ? Math.floor(i / 3) % 20 : ""};;;Колір ${i % 3};;${10 + (i % 50)};${20 + (i % 90)};${i % 7};1`.replace(
        "Категорія ;",
        ";",
      ),
    );
    const started = performance.now();
    const result = await load(ctx, csv(...rows));
    const seconds = (performance.now() - started) / 1000;
    expect(result).toMatchObject({ created: 1000, variants: 3000, errors: 0, categories: 20 });
    expect(await db().stockMovement.count({ where: { tenantId: ctx.tenantId } })).toBe(
      rows.filter((_, i) => i % 7 > 0).length,
    );
    expect((await checkIntegrity(ctx)).stock).toEqual([]);
    expect(seconds).toBeLessThan(20);
    console.info(`Імпорт 3000 рядків: ${seconds.toFixed(1)} с`);

    // Вивантажений каталог, завантажений назад, не має створити змін або дублікатів.
    for (const format of ["xlsx", "csv"] as const) {
      const { bytes } = await download(ctx, "products", format);
      const upload = await uploadImport(ctx, bytes, `товари.${format}`);
      expect(upload.rowsTotal).toBe(3000);
      expect((await preview(ctx, upload)).counts).toMatchObject({
        created: 0,
        variants: 0,
        updated: 0,
        same: 3000,
        errors: 0,
      });
    }
  }, 60_000);

  it("Windows-1251, коми та некоректні файли", async () => {
    const ctx = await createOrg();
    const cp1251 = Uint8Array.from(
      [...'Назва,Ціна продажу\n"Їжак, великий",15'].map((char) => {
        const code = char.charCodeAt(0);
        if (code < 128) return code;
        const special: Record<string, number> = {
          Ї: 0xaf,
          ї: 0xbf,
          і: 0xb3,
          І: 0xb2,
          є: 0xba,
          Є: 0xaa,
          ґ: 0xb4,
          Ґ: 0xa5,
        };
        return special[char] ?? code - 0x410 + 0xc0;
      }),
    );
    const upload = await uploadImport(ctx, cp1251, "старий.csv");
    expect((await preview(ctx, upload)).rows[0]).toMatchObject({ name: "Їжак, великий", salePrice: "15" });
    await expect(uploadImport(ctx, new Uint8Array(), "x.csv")).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(uploadImport(ctx, new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]), "x.xlsx")).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(uploadImport(ctx, new Uint8Array(6_000_000), "x.csv")).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("експорт", () => {
  it("кожен набір вивантажується в обох форматах, а підсумки збігаються з обліком", async () => {
    const ctx = await createOrg();
    const category = await createCategory(ctx, { name: "Чай; зелений", parentId: null });
    const { variantId } = await addProduct(ctx, {
      name: '=HYPERLINK("http://x")',
      quantity: "10",
      cost: "60",
      price: "100",
      categoryId: category.id,
    });
    const purchase = await orderPurchase(ctx, { items: [{ variantId, quantity: "2", unitPrice: "70" }] });
    await receive(ctx, purchase.id);
    await payPurchase(ctx, purchase.id, { amount: "40" });
    const sold = await sell(ctx, [{ variantId, quantity: "3" }], "300", {
      payments: [
        { method: "CASH", amount: "100" },
        { method: "CASHLESS", amount: "200" },
      ],
    });
    const item = (await inTenant(ctx, (tx) => getSale(tx, ctx, sold.id))).items[0]!;
    await giveBack(ctx, sold.id, {
      reason: "OTHER",
      items: [{ saleItemId: item.id, quantity: "1", condition: "RESALABLE" }],
      refunds: [{ method: "CASH", amount: "100" }],
    });

    for (const { key: dataset } of EXPORT_DATASETS) {
      for (const format of ["csv", "xlsx"] as const) {
        const { response, bytes } = await download(ctx, dataset, format, {
          period: "custom",
          from: "2026-01-01",
          to: today(),
        });
        // Назва файла має дату крамниці, а не сервера, який живе за UTC.
        expect(decodeURIComponent(response.headers.get("content-disposition") ?? ""), dataset).toMatch(
          new RegExp(`^attachment; .*${today()}\\.${format}$`),
        );
        const table = await parseTable(bytes).catch((error: Error) =>
          dataset === "expenses" ? null : Promise.reject(error),
        );
        if (table) expect(table.rows.length, dataset).toBeGreaterThan(0);
      }
    }
    const { bytes } = await download(ctx, "sales", "csv", { period: "today" });
    const sales = await parseTable(bytes);
    const cell = (name: string) => sales.rows[0]![sales.columns.indexOf(name)];
    expect([
      cell("Чек"),
      cell("Кількість"),
      cell("Сума, UAH"),
      cell("Повернено, UAH"),
      cell("Готівка за чек, UAH"),
      cell("Безготівка за чек, UAH"),
    ]).toEqual([sold.number, "3", "300,00", "100,00", "100,00", "200,00"]);
    // Назва, схожа на формулу, не має виконатися в Excel.
    expect(new TextDecoder().decode(bytes)).toContain(`'=HYPERLINK`);
    const stock = await parseTable((await download(ctx, "stock")).bytes);
    expect(stock.rows).toHaveLength(1);
    const log = await db().auditLog.count({ where: { tenantId: ctx.tenantId, action: "data.export" } });
    expect(log).toBe(EXPORT_DATASETS.length * 2 + 2);
  });

  it("без дозволу на собівартість відповідні стовпці відсутні", async () => {
    const owner = await createOrg();
    await addProduct(owner, { quantity: "1", cost: "61" });
    const admin = await addMember(owner, "ADMIN");
    for (const dataset of ["products", "stock", "movements", "sales"] as const) {
      const text = new TextDecoder().decode((await download(admin, dataset, "csv")).bytes);
      expect(text, dataset).not.toMatch(/Собівартість|Закупівельна|Вартість|Прибуток/);
    }
    await expect(exportDataset(admin, "report-profit", { format: "csv" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("шаблон імпорту містить лише заголовки, які розпізнає імпорт", async () => {
    const ctx = await createOrg();
    const bytes = new Uint8Array(await (await importTemplate(ctx)).arrayBuffer());
    await expect(parseTable(bytes)).rejects.toMatchObject({ code: "VALIDATION" }); // без рядків завантажувати нічого
    const columns = await templateColumns(ctx);
    expect(columns).toHaveLength(IMPORT_FIELDS.length);
    expect(Object.values(suggestMapping(columns)).sort((a, b) => a - b)).toEqual(columns.map((_, index) => index));
  });
});
