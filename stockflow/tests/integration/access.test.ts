import { describe, expect, it } from "vitest";
import { DEFAULT_ROLE_PERMISSIONS, PERMISSION_KEYS } from "@/lib/permissions";
import { productSchema, supplierSchema } from "@/lib/schemas/catalog";
import { expenseSchema } from "@/lib/schemas/finance";
import { stockOperationSchema } from "@/lib/schemas/stock";
import { loadContext } from "@/server/auth/context";
import { db } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { catalogByIds, findByBarcode, listProducts, searchCatalog } from "@/server/repositories/catalog";
import { listMovements, listStock } from "@/server/repositories/stock";
import { categoryTree, createCategory, deleteCategory } from "@/server/services/categories";
import { createExpense, deleteExpense } from "@/server/services/expenses";
import { exportDataset } from "@/server/services/exports";
import { uploadImport } from "@/server/services/imports";
import { applyInventory, assertInventory, getInventory, startInventory } from "@/server/services/inventory";
import { listNotifications } from "@/server/services/notifications";
import { bulkProducts, createProduct, duplicateProduct, getProduct, updateProduct } from "@/server/services/products";
import { cancelPurchase, getPurchase } from "@/server/services/purchases";
import { getSale } from "@/server/services/sales";
import { checkIntegrity, createWarehouse, updateOrganization } from "@/server/services/settings";
import { stockOperation } from "@/server/services/stock";
import { createSupplier, deleteSupplier, getSupplier, updateSupplier } from "@/server/services/suppliers";
import {
  createMemberResetLink,
  invite,
  listMembers,
  listRoles,
  updateMember,
  updateRolePermissions,
} from "@/server/services/users";
import {
  addMember,
  addProduct,
  contextFor,
  createOrg,
  createUser,
  defaultWarehouse,
  giveBack,
  inTenant,
  key,
  orderPurchase,
  payPurchase,
  receive,
  sell,
  stockOf,
} from "./support/factory";

type Ctx = Awaited<ReturnType<typeof createOrg>>;
const productInput = (name: string) => productSchema.parse({ name, variants: [{ salePrice: "1" }] });
const supplierInput = (name: string) => supplierSchema.parse({ name });

/** Організація, у якій є хоча б один запис кожного виду. */
async function fullOrg(): Promise<{ ctx: Ctx; ids: Record<string, string> }> {
  const ctx = await createOrg();
  const category = await createCategory(ctx, { name: "Категорія", parentId: null });
  const product = await addProduct(ctx, {
    quantity: "20",
    categoryId: category.id,
    barcode: "4820000000017",
    minStock: "50",
  });
  const purchase = await orderPurchase(ctx, {
    items: [{ variantId: product.variantId, quantity: "5", unitPrice: "10" }],
    costs: [{ type: "SHIPPING", amount: "5", currency: "UAH", exchangeRate: "1" }],
  });
  await receive(ctx, purchase.id, ["2"]);
  await payPurchase(ctx, purchase.id, { amount: "10" });
  const sale = await sell(ctx, [{ variantId: product.variantId, quantity: "2" }], "200");
  const item = (await inTenant(ctx, (tx) => getSale(tx, ctx, sale.id))).items[0]!;
  await giveBack(ctx, sale.id, {
    reason: "OTHER",
    items: [{ saleItemId: item.id, quantity: "1", condition: "RESALABLE" }],
    refunds: [{ method: "CASH", amount: "100" }],
  });
  const expenseCategory = await db().expenseCategory.findFirstOrThrow({
    where: { tenantId: ctx.tenantId, key: "RENT" },
  });
  const expense = await createExpense(
    ctx,
    expenseSchema.parse({ categoryId: expenseCategory.id, amount: "10", expenseDate: "2026-12-01", payment: null }),
    key(),
  );
  const inventory = await startInventory(
    ctx,
    { warehouseId: await defaultWarehouse(ctx), categoryId: null, comment: null },
    key(),
  );
  await addMember(ctx, "MANAGER");
  const { url } = await invite(ctx, {
    email: `${key()}@example.test`,
    roleId: (await db().role.findFirstOrThrow({ where: { tenantId: ctx.tenantId, key: "EMPLOYEE" } })).id,
  });
  await uploadImport(ctx, new TextEncoder().encode("Назва;Ціна продажу\nТовар;10"), "file.csv");
  return {
    ctx,
    ids: {
      category: category.id,
      product: product.id,
      variant: product.variantId,
      purchase: purchase.id,
      supplier: purchase.supplier.id,
      sale: sale.id,
      saleItem: item.id,
      expense: expense.id,
      inventory: inventory.id,
      invitation: url,
    },
  };
}

describe("ізоляція організацій", () => {
  it("кожна таблиця з даними організації має обов'язковий захист на рівні рядків", async () => {
    const tables = await db().$queryRaw<{ name: string; enabled: boolean; policies: number }[]>`
      SELECT c.relname AS name, c.relrowsecurity AS enabled, (SELECT COUNT(*) FROM pg_policy p WHERE p.polrelid = c.oid)::int AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
      WHERE n.nspname = 'public' AND c.relkind = 'r'`;
    expect(tables.length).toBeGreaterThan(25);
    expect(tables.filter((table) => !table.enabled || table.policies === 0)).toEqual([]);
  });

  it("у контексті однієї організації жодна таблиця не показує і не змінює рядків іншої", async () => {
    const { ctx: a } = await fullOrg();
    const { ctx: b } = await fullOrg();
    const tables = await db().$queryRaw<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_class c JOIN pg_attribute t ON t.attrelid = c.oid AND t.attname = 'tenant_id' AND NOT t.attisdropped
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' ORDER BY 1`;
    const empty: string[] = [];
    for (const { name } of tables) {
      const [own, foreign] = await withTenant(b.tenantId, async (tx) => {
        const rows = await tx.$queryRawUnsafe<{ own: number; foreign: number }[]>(
          `SELECT COUNT(*) FILTER (WHERE tenant_id = '${b.tenantId}')::int AS own, COUNT(*) FILTER (WHERE tenant_id <> '${b.tenantId}')::int AS foreign FROM "${name}"`,
        );
        return [rows[0]!.own, rows[0]!.foreign];
      });
      expect(foreign, `${name}: видно чужі рядки`).toBe(0);
      if (own === 0) empty.push(name);
    }
    // Порожніми лишаються тільки таблиці, у які цей сценарій нічого не пише: інакше перевірка нічого б не довела.
    expect(empty).toEqual(["attachments", "cost_calculations", "cost_layers", "exchange_rates", "notification_reads"]);

    const before = await db().product.findMany({
      where: { tenantId: a.tenantId },
      select: { id: true, name: true, updatedAt: true },
    });
    expect(
      await withTenant(
        b.tenantId,
        (tx) => tx.$executeRaw`UPDATE products SET name = 'зламано' WHERE tenant_id = ${a.tenantId}::uuid`,
      ),
    ).toBe(0);
    await expect(
      withTenant(
        b.tenantId,
        (tx) =>
          tx.$executeRaw`INSERT INTO suppliers (id, tenant_id, name, updated_at) VALUES (gen_random_uuid(), ${a.tenantId}::uuid, 'чужий', now())`,
      ),
    ).rejects.toThrow(/row-level security/);
    expect(
      await db().product.findMany({
        where: { tenantId: a.tenantId },
        select: { id: true, name: true, updatedAt: true },
      }),
    ).toEqual(before);
  });

  it("без вибраної організації дані недоступні, а роль застосунку не бачить паролів", async () => {
    await createOrg();
    const rows = await db().$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('role', 'stockflow_app', true)`;
      return tx.$queryRaw<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM organizations`;
    });
    expect(rows).toEqual([{ count: 0 }]);
    const ctx = await createOrg();
    for (const table of ["accounts", "sessions", "verifications", "rate_limits"]) {
      await expect(
        inTenant(ctx, (tx) => tx.$queryRawUnsafe(`SELECT * FROM ${table} LIMIT 1`)),
        table,
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("сервіси відповідають «не знайдено» на будь-який чужий ідентифікатор", async () => {
    const { ids } = await fullOrg();
    const other = await createOrg();
    const own = await addProduct(other, { quantity: "5" });
    const warehouseId = await defaultWarehouse(other);
    const attempts: Record<string, () => Promise<unknown>> = {
      getProduct: () => inTenant(other, (tx) => getProduct(tx, other, ids.product!)),
      updateProduct: () => updateProduct(other, ids.product!, productInput("x")),
      duplicateProduct: () => duplicateProduct(other, ids.product!, key()),
      deleteProduct: () => bulkProducts(other, { action: "delete", ids: [ids.product!] }),
      sale: () => sell(other, [{ variantId: ids.variant!, quantity: "1" }], "100"),
      getSale: () => inTenant(other, (tx) => getSale(tx, other, ids.sale!)),
      returnSale: () =>
        giveBack(other, ids.sale!, {
          reason: "OTHER",
          items: [{ saleItemId: ids.saleItem!, quantity: "1", condition: "RESALABLE" }],
          refunds: [{ method: "CASH", amount: "100" }],
        }),
      getPurchase: () => inTenant(other, (tx) => getPurchase(tx, other, ids.purchase!)),
      cancelPurchase: () => cancelPurchase(other, ids.purchase!),
      purchaseFromForeignSupplier: () =>
        orderPurchase(other, {
          supplierId: ids.supplier!,
          items: [{ variantId: own.variantId, quantity: "1", unitPrice: "1" }],
        }),
      purchaseOfForeignProduct: () =>
        orderPurchase(other, { items: [{ variantId: ids.variant!, quantity: "1", unitPrice: "1" }] }),
      getSupplier: () => inTenant(other, (tx) => getSupplier(tx, other, ids.supplier!)),
      updateSupplier: () => updateSupplier(other, ids.supplier!, supplierInput("x")),
      deleteSupplier: () => deleteSupplier(other, ids.supplier!),
      deleteExpense: () => deleteExpense(other, ids.expense!),
      applyInventory: () => applyInventory(other, ids.inventory!, key()),
      stock: () =>
        stockOperation(
          other,
          { type: "WRITE_OFF", warehouseId, reason: "x", items: [{ variantId: ids.variant!, quantity: "1" }] },
          key(),
        ),
    };
    for (const [name, attempt] of Object.entries(attempts))
      await expect(attempt(), name).rejects.toMatchObject({ code: "NOT_FOUND" });
    const category = { ...productInput("x"), categoryId: ids.category! };
    await expect(createProduct(other, category, key())).rejects.toMatchObject({
      code: "VALIDATION",
      message: "Обраної категорії вже немає.",
    });
    await expect(updateProduct(other, own.id, category)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      createProduct(other, { ...productInput("x"), supplierId: ids.supplier! }, key()),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await inTenant(other, (tx) => catalogByIds(tx, other, [ids.variant!], null))).toEqual([]);
    expect(await inTenant(other, (tx) => findByBarcode(tx, other, "4820000000017", null))).toBeNull();
  });

  it("один користувач у двох організаціях працює лише в тій, яку обрав", async () => {
    const a = await createOrg();
    const b = await createOrg();
    const user = await createUser("Спільний");
    for (const [ctx, role] of [
      [a, "ADMIN"],
      [b, "EMPLOYEE"],
    ] as const) {
      const { id: roleId } = await db().role.findFirstOrThrow({ where: { tenantId: ctx.tenantId, key: role } });
      await db().membership.create({ data: { tenantId: ctx.tenantId, userId: user.id, roleId } });
    }
    expect(await contextFor(user, a.tenantId)).toMatchObject({ tenantId: a.tenantId, roleKey: "ADMIN" });
    expect(await contextFor(user, b.tenantId)).toMatchObject({ tenantId: b.tenantId, roleKey: "EMPLOYEE" });
    // Невідома організація не відкриває чужих даних: береться власна.
    expect((await contextFor(user, (await createOrg()).tenantId)).tenantId).toBe(a.tenantId);
  });
});

describe("ролі та дозволи", () => {
  it("довідник дозволів у коді збігається з базою", async () => {
    const rows = await db().permission.findMany({ select: { key: true } });
    expect(rows.map((row) => row.key).sort()).toEqual([...PERMISSION_KEYS].sort());
  });

  it("сервер відмовляє в кожній дії, на яку роль не має дозволу", async () => {
    const { ctx: owner, ids } = await fullOrg();
    const { variantId } = await addProduct(owner, { quantity: "5" });
    const warehouseId = await defaultWarehouse(owner);
    const role = await db().role.findFirstOrThrow({ where: { tenantId: owner.tenantId, key: "MANAGER" } });
    const actions = {
      "products.manage": (ctx: Ctx) => createProduct(ctx, productInput(`Товар ${key()}`), key()),
      "products.delete": (ctx: Ctx) => bulkProducts(ctx, { action: "delete", ids: [ids.product!] }),
      "stock.adjust": (ctx: Ctx) =>
        stockOperation(
          ctx,
          { type: "WRITE_OFF", warehouseId, reason: "x", items: [{ variantId, quantity: "1" }] },
          key(),
        ),
      "purchases.manage": (ctx: Ctx) => cancelPurchase(ctx, ids.purchase!),
      "purchases.receive": (ctx: Ctx) => receive(ctx, ids.purchase!, ["1"]),
      "purchases.pay": (ctx: Ctx) => payPurchase(ctx, ids.purchase!, { amount: "1" }),
      "suppliers.manage": (ctx: Ctx) => createSupplier(ctx, supplierInput(`Постачальник ${key()}`)),
      "expenses.manage": (ctx: Ctx) => deleteExpense(ctx, ids.expense!),
      "inventory.approve": (ctx: Ctx) => applyInventory(ctx, ids.inventory!, key()),
      "data.import": (ctx: Ctx) => uploadImport(ctx, new TextEncoder().encode("Назва;Ціна продажу\nТовар;10"), "x.csv"),
      "data.export": (ctx: Ctx) => exportDataset(ctx, "products", { format: "csv" }),
      "users.manage": (ctx: Ctx) => invite(ctx, { email: `${key()}@example.test`, roleId: role.id }),
      "settings.manage": (ctx: Ctx) => checkIntegrity(ctx),
    } as const;
    for (const roleKey of ["ADMIN", "MANAGER", "EMPLOYEE"] as const) {
      const member = await addMember(owner, roleKey);
      for (const [permission, action] of Object.entries(actions)) {
        if ((DEFAULT_ROLE_PERMISSIONS[roleKey] as readonly string[]).includes(permission)) continue;
        await expect(action(member), `${roleKey}: ${permission}`).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
    }
    const employee = await addMember(owner, "EMPLOYEE");
    await expect(createWarehouse(employee, { name: "Склад", address: null })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      updateOrganization(employee, { name: "x", timezone: "UTC", allowNegativeStock: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(exportDataset(await addMember(owner, "ADMIN"), "expenses", { format: "csv" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("закупівельних цін не видно без дозволу, а введені такою людиною ціни ігноруються", async () => {
    const owner = await createOrg();
    const { id, variantId } = await addProduct(owner, { quantity: "3", cost: "60" });
    const admin = await addMember(owner, "ADMIN");
    const seen = await inTenant(admin, async (tx) => ({
      product: await getProduct(tx, admin, id),
      list: await listProducts(tx, admin, { q: "", stock: "all", sort: "name", page: 1 }),
      search: await searchCatalog(tx, admin, "товар", null, 10),
      stock: await listStock(tx, admin, { q: "", stock: "all", sort: "name", page: 1 }),
    }));
    expect(seen.product.variants[0]!.purchasePrice).toBeNull();
    expect([
      seen.list.items[0]!.purchase_price,
      seen.list.items[0]!.stock_cost,
      seen.search[0]!.purchase_price,
      seen.stock.items[0]!.cost,
    ]).toEqual([null, null, null, null]);
    expect(JSON.stringify(seen)).not.toMatch(/"(60|180)(\.0+)?"/);

    const input = productSchema.parse({
      name: "Змінено",
      variants: [{ id: variantId, sku: seen.product.variants[0]!.sku, salePrice: "120", purchasePrice: "1" }],
    });
    await updateProduct(admin, id, input);
    expect((await db().productVariant.findUniqueOrThrow({ where: { id: variantId } })).purchasePrice?.toFixed()).toBe(
      "60",
    );
    // Надходження без закупівлі: залишок росте за поточною собівартістю, а не за надісланою.
    const warehouseId = await defaultWarehouse(owner);
    const receipt = { type: "RECEIPT", warehouseId, reason: "x", items: [{ variantId, quantity: "1", unitCost: "1" }] };
    await stockOperation(admin, stockOperationSchema.parse(receipt), key());
    expect(await stockOf(owner, variantId)).toEqual({ quantity: "4", cost: "240" });
  });

  it("працівник із дозволеними категоріями бачить і продає лише їх", async () => {
    const owner = await createOrg();
    const allowed = await createCategory(owner, { name: "Чай", parentId: null });
    const green = await createCategory(owner, { name: "Зелений", parentId: allowed.id });
    const hidden = await createCategory(owner, { name: "Кава", parentId: null });
    const tea = await addProduct(owner, { name: "Сенча", quantity: "5", categoryId: green.id });
    const coffee = await addProduct(owner, {
      name: "Арабіка",
      quantity: "5",
      categoryId: hidden.id,
      barcode: "4820000000024",
    });
    const employee = await addMember(owner, "MANAGER", [allowed.id]);
    const seen = await inTenant(employee, async (tx) => ({
      list: (await listProducts(tx, employee, { q: "", stock: "all", sort: "name", page: 1 })).items.map((p) => p.name),
      search: await searchCatalog(tx, employee, "арабіка", null, 10),
      barcode: await findByBarcode(tx, employee, "4820000000024", null),
      stock: (await listStock(tx, employee, { q: "", stock: "all", sort: "name", page: 1 })).items.map(
        (p) => p.product_name,
      ),
      categories: (await categoryTree(tx, employee)).map((c) => c.name),
    }));
    expect(seen).toEqual({ list: ["Сенча"], search: [], barcode: null, stock: ["Сенча"], categories: ["Чай"] });
    await expect(inTenant(employee, (tx) => getProduct(tx, employee, coffee.id))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(updateProduct(employee, coffee.id, productInput("x"))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(sell(employee, [{ variantId: coffee.variantId, quantity: "1" }], "100")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await sell(employee, [{ variantId: tea.variantId, quantity: "1" }], "100");
    expect((await stockOf(owner, coffee.variantId)).quantity).toBe("5");
    // Зведені дані всієї організації для такого працівника закриті, навіть якщо роль їх дозволяє.
    expect(employee.permissions.has("dashboard.view")).toBe(false);
    expect(employee.permissions.has("sales.viewAll")).toBe(false);
  });

  it("обмежений категоріями працівник не бачить і не змінює на складі чужого товару", async () => {
    const owner = await createOrg();
    const allowed = await createCategory(owner, { name: "Чай", parentId: null });
    const hidden = await createCategory(owner, { name: "Кава", parentId: null });
    const tea = await addProduct(owner, { name: "Сенча", quantity: "5", categoryId: allowed.id, minStock: "9" });
    const coffee = await addProduct(owner, { name: "Арабіка", quantity: "5", categoryId: hidden.id, minStock: "9" });
    const warehouseId = await defaultWarehouse(owner);
    const { id: toWarehouseId } = await createWarehouse(owner, { name: "Другий", address: null });
    const count = await startInventory(owner, { warehouseId, categoryId: null, comment: null }, key());
    // Типові права адміністратора: складські операції, інвентаризація і сповіщення про залишки.
    const admin = await addMember(owner, "ADMIN", [allowed.id]);

    const operation = (type: string, variantId: string): Promise<unknown> =>
      stockOperation(
        admin,
        stockOperationSchema.parse({
          type,
          warehouseId,
          ...(type === "TRANSFER" ? { toWarehouseId } : {}),
          reason: "Перевірка",
          items: [{ variantId, ...(type === "ADJUSTMENT" ? { actualQuantity: "4" } : { quantity: "1" }) }],
        }),
        key(),
      );
    for (const type of ["RECEIPT", "WRITE_OFF", "ADJUSTMENT", "TRANSFER"])
      await expect(operation(type, coffee.variantId), type).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await stockOf(owner, coffee.variantId, warehouseId)).quantity).toBe("5");
    await operation("WRITE_OFF", tea.variantId);
    expect((await stockOf(owner, tea.variantId)).quantity).toBe("4");

    // Інвентаризація рахує весь склад, тому її для такого працівника наче немає.
    await expect(inTenant(admin, (tx) => getInventory(tx, admin, count.id))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(inTenant(admin, (tx) => assertInventory(tx, admin, count.id))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    const names = async (ctx: Ctx) => ({
      journal: (await inTenant(ctx, (tx) => listMovements(tx, ctx, { q: "" }))).items.map((item) => item.product_name),
      alerts: (await listNotifications(ctx, 1, "all")).items.map(({ body }) => body.split(":")[0]).sort(),
      unread: (await listNotifications(ctx, 1, "all")).unread,
    });
    expect(await names(admin)).toEqual({ journal: ["Сенча", "Сенча"], alerts: ["Сенча"], unread: 1 });
    expect((await names(owner)).alerts).toEqual(["Арабіка", "Сенча"]);
  });

  it("журнал руху веде лише до документів, які людина може відкрити", async () => {
    const owner = await createOrg();
    const product = await addProduct(owner, { quantity: "5" });
    const purchase = await orderPurchase(owner, {
      items: [{ variantId: product.variantId, quantity: "2", unitPrice: "50" }],
    });
    await receive(owner, purchase.id);
    const item = { variantId: product.variantId, quantity: "1" };
    const sale = await sell(owner, [item], "100");
    const [sold] = (await inTenant(owner, (tx) => getSale(tx, owner, sale.id))).items;
    await giveBack(owner, sale.id, {
      reason: "NOT_SUITABLE",
      items: [{ saleItemId: sold!.id, quantity: "1", condition: "RESALABLE" }],
      refunds: [{ method: "CASH", amount: "100" }],
    });
    const role = (await inTenant(owner, listRoles)).find(({ key }) => key === "EMPLOYEE")!;
    await updateRolePermissions(owner, role.id, { permissions: ["sales.create", "stock.view"] });
    const employee = await addMember(owner, "EMPLOYEE");
    const own = await sell(employee, [item], "100");

    const documents = async (ctx: Ctx) =>
      (await inTenant(ctx, (tx) => listMovements(tx, ctx, { q: "" }))).items.map(({ type, document }) => [
        type,
        document && `${document.type} ${document.id}`,
      ]);
    expect(await documents(owner)).toEqual([
      ["SALE", `SALE ${own.id}`],
      ["RETURN", `SALE ${sale.id}`],
      ["SALE", `SALE ${sale.id}`],
      ["RECEIPT", `PURCHASE ${purchase.id}`],
      ["RECEIPT", null],
    ]);
    expect(await documents(employee)).toEqual([
      ["SALE", `SALE ${own.id}`],
      ["RETURN", null],
      ["SALE", null],
      ["RECEIPT", null],
      ["RECEIPT", null],
    ]);
  });

  it("вимкнений учасник втрачає доступ одразу, зміна ролі діє з наступного запиту", async () => {
    const owner = await createOrg();
    const member = await addMember(owner, "MANAGER");
    const roles = await inTenant(owner, listRoles);
    const adminRole = roles.find((role) => role.key === "ADMIN")!;
    const session = { sessionId: key(), userId: member.userId, name: "x", email: "x", activeTenantId: owner.tenantId };
    await updateMember(owner, member.membershipId, { roleId: adminRole.id, status: "ACTIVE", categoryScope: [] });
    expect((await loadContext(session))?.roleKey).toBe("ADMIN");
    await updateMember(owner, member.membershipId, { roleId: adminRole.id, status: "DISABLED", categoryScope: [] });
    expect(await loadContext(session)).toBeNull();
  });

  it("категорію, якою обмежено працівника, не видалити, а його доступ можна змінити завжди", async () => {
    const owner = await createOrg();
    const { id: kitchen } = await createCategory(owner, { name: "Кухня", parentId: null });
    const { id: decor } = await createCategory(owner, { name: "Декор", parentId: null });
    await addProduct(owner, { name: "Ваза", categoryId: decor });
    const member = await addMember(owner, "MANAGER", [kitchen]);
    const roleId = (await inTenant(owner, listRoles)).find((role) => role.key === "MANAGER")!.id;
    const session = { sessionId: key(), userId: member.userId, name: "x", email: "x", activeTenantId: owner.tenantId };
    const set = (status: "ACTIVE" | "DISABLED", categoryScope: string[]) =>
      updateMember(owner, member.membershipId, { roleId, status, categoryScope });
    const seen = async (): Promise<string[]> => {
      const ctx = (await loadContext(session))!;
      return (
        await inTenant(ctx, (tx) => listProducts(tx, ctx, { q: "", stock: "all", sort: "name", page: 1 }))
      ).items.map((item) => item.name);
    };

    await expect(deleteCategory(owner, kitchen)).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining(member.userName),
    });

    // Працівник пішов: категорія більше нікого не обмежує, і її можна прибрати.
    await set("DISABLED", [kitchen]);
    await deleteCategory(owner, kitchen);
    // Він повернувся: видалена категорія не відкриває йому решти товарів, а змінити чи вимкнути доступ можна.
    await set("ACTIVE", [kitchen]);
    expect(await seen()).toEqual([]);
    await expect(set("ACTIVE", [key()])).rejects.toMatchObject({ code: "NOT_FOUND" });
    await set("ACTIVE", [decor]);
    expect(await seen()).toEqual(["Ваза"]);
    await expect(set("ACTIVE", [kitchen])).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("керівник користувачів не може підвищити права понад власні", async () => {
    const owner = await createOrg();
    const roles = await inTenant(owner, listRoles);
    const roleId = (roleKey: string) => roles.find((role) => role.key === roleKey)!.id;
    await updateRolePermissions(owner, roleId("MANAGER"), {
      permissions: ["users.manage", "products.view", "sales.create"],
    });
    const manager = await addMember(owner, "MANAGER");
    const employee = await addMember(owner, "EMPLOYEE");
    await expect(invite(manager, { email: "new@example.test", roleId: roleId("ADMIN") })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(invite(manager, { email: "new@example.test", roleId: roleId("OWNER") })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(
      updateMember(manager, employee.membershipId, { roleId: roleId("ADMIN"), status: "ACTIVE", categoryScope: [] }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      updateMember(manager, manager.membershipId, { roleId: roleId("EMPLOYEE"), status: "ACTIVE", categoryScope: [] }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      updateMember(manager, owner.membershipId, { roleId: roleId("EMPLOYEE"), status: "DISABLED", categoryScope: [] }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      updateRolePermissions(manager, roleId("EMPLOYEE"), { permissions: ["users.manage"] }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updateRolePermissions(owner, roleId("OWNER"), { permissions: [] })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    // Залежні дозволи додаються самі: знижка без права продажу не має сенсу.
    expect(await updateRolePermissions(owner, roleId("EMPLOYEE"), { permissions: ["sales.discount"] })).toEqual({
      permissions: ["products.view", "sales.create", "sales.discount"],
    });
    expect((await inTenant(owner, listMembers)).members).toHaveLength(3);

    // Користувач двох організацій: посилання для пароля від однієї з них відкрило б дані іншої.
    const second = await createOrg();
    await db().membership.create({
      data: {
        tenantId: second.tenantId,
        userId: employee.userId,
        roleId: (await db().role.findFirstOrThrow({ where: { tenantId: second.tenantId, key: "EMPLOYEE" } })).id,
      },
    });
    await expect(createMemberResetLink(owner, employee.membershipId)).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
