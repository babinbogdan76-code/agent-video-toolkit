import { describe, expect, it } from "vitest";
import { resolvePeriod } from "@/lib/period";
import { inventoryCountSchema } from "@/lib/schemas/stock";
import { profitReport } from "@/server/repositories/reports";
import { createCategory } from "@/server/services/categories";
import {
  applyInventory,
  cancelInventory,
  countItem,
  getInventory,
  listInventories,
  listInventoryItems,
  startInventory,
} from "@/server/services/inventory";
import { listNotifications } from "@/server/services/notifications";
import { checkIntegrity } from "@/server/services/settings";
import { addMember, addProduct, createOrg, defaultWarehouse, inTenant, key, sell, stockOf } from "./support/factory";

type Ctx = Awaited<ReturnType<typeof createOrg>>;
const start = async (ctx: Ctx, categoryId: string | null = null) =>
  await startInventory(ctx, { warehouseId: await defaultWarehouse(ctx), categoryId, comment: null }, key());
const count = (ctx: Ctx, id: string, variantId: string, quantity: string | null, mode: "set" | "add" = "set") =>
  countItem(ctx, id, inventoryCountSchema.parse({ variantId, quantity, mode }));
const read = (ctx: Ctx, id: string) => inTenant(ctx, (tx) => getInventory(tx, ctx, id));

describe("інвентаризація", () => {
  it("до підтвердження залишки не змінюються, продаж під час підрахунку не створює нестачі", async () => {
    const ctx = await createOrg();
    const a = await addProduct(ctx, { quantity: "10", cost: "60", price: "100" });
    const b = await addProduct(ctx, { quantity: "5", cost: "10", price: "20" });
    const untouched = await addProduct(ctx, { quantity: "4" });
    const { id, number } = await start(ctx);
    expect(number).toBe("ІН-0001");
    expect((await read(ctx, id)).summary).toMatchObject({ items: 3, counted: 0, different: 0 });

    await count(ctx, id, a.variantId, "8");
    await count(ctx, id, b.variantId, "6");
    expect((await stockOf(ctx, a.variantId)).quantity).toBe("10");
    await sell(ctx, [{ variantId: a.variantId, quantity: "1" }], "100");
    const before = await read(ctx, id);
    expect(before.summary).toMatchObject({
      counted: 2,
      different: 2,
      shortage_quantity: "2",
      shortage_value: "120",
      surplus_quantity: "1",
      surplus_value: "10",
    });

    await applyInventory(ctx, id, key());
    expect(await stockOf(ctx, a.variantId)).toEqual({ quantity: "7", cost: "420" });
    expect(await stockOf(ctx, b.variantId)).toEqual({ quantity: "6", cost: "60" });
    expect((await stockOf(ctx, untouched.variantId)).quantity).toBe("4");
    expect(await read(ctx, id)).toMatchObject({
      status: "COMPLETED",
      itemsCounted: 2,
      shortageValue: "120",
      surplusValue: "10",
      completedBy: { name: "Власник" },
    });
    await expect(count(ctx, id, a.variantId, "1")).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(applyInventory(ctx, id, key())).rejects.toMatchObject({ code: "CONFLICT" });

    const { items } = await listNotifications(ctx, 1, "all");
    expect(items.filter((n) => n.type === "INVENTORY_COMPLETED")).toHaveLength(1);
    const report = await inTenant(ctx, (tx) =>
      profitReport(tx, ctx, resolvePeriod({ period: "today" }, ctx.settings.timezone)),
    );
    expect(report).toMatchObject({ grossProfit: "40", stockLosses: "110", netProfit: "-70" });
    expect((await checkIntegrity(ctx)).stock).toEqual([]);
    expect((await inTenant(ctx, (tx) => listInventories(tx, ctx, 1))).items[0]).toMatchObject({
      items: 3,
      counted: 2,
      shortage_value: "120",
    });
  });

  it("сканування додає по одиниці, підрахунок можна скасувати, фільтри показують потрібне", async () => {
    const ctx = await createOrg();
    const a = await addProduct(ctx, { name: "Лампа", quantity: "3" });
    const b = await addProduct(ctx, { name: "Свічка", quantity: "1" });
    const { id } = await start(ctx);
    await Promise.all(Array.from({ length: 5 }, () => count(ctx, id, a.variantId, "1", "add")));
    expect(await count(ctx, id, a.variantId, "1", "add")).toMatchObject({
      counted_quantity: "6",
      expected_quantity: "3",
    });
    await count(ctx, id, b.variantId, "1");
    const items = (filter: "all" | "pending" | "counted" | "different", q = "") =>
      inTenant(ctx, async (tx) =>
        (await listInventoryItems(tx, ctx, id, { q, filter, page: 1 })).items.map((item) => item.product_name),
      );
    expect(await items("different")).toEqual(["Лампа"]);
    expect(await items("counted")).toHaveLength(2);
    await count(ctx, id, b.variantId, null);
    expect(await items("pending")).toEqual(["Свічка"]);
    expect(await items("all", "ламп")).toEqual(["Лампа"]);
    await expect(count(ctx, id, b.variantId, "0.5")).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("за категорією рахуються лише її товари та підкатегорії", async () => {
    const ctx = await createOrg();
    const parent = await createCategory(ctx, { name: "Електроніка", parentId: null });
    const child = await createCategory(ctx, { name: "Кабелі", parentId: parent.id });
    await addProduct(ctx, { categoryId: parent.id });
    await addProduct(ctx, { categoryId: child.id });
    await addProduct(ctx);
    const { id } = await start(ctx, parent.id);
    expect((await read(ctx, id)).summary.items).toBe(2);
    const empty = await createCategory(ctx, { name: "Порожня", parentId: null });
    await expect(start(ctx, empty.id)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("менеджер рахує, але підтвердити не може; два підтвердження не застосуються двічі", async () => {
    const owner = await createOrg();
    const { variantId } = await addProduct(owner, { quantity: "10" });
    const manager = await addMember(owner, "MANAGER");
    const { id } = await start(manager);
    await count(manager, id, variantId, "7");
    expect((await inTenant(manager, (tx) => getInventory(tx, manager, id))).summary.shortage_value).toBeNull();
    await expect(applyInventory(manager, id, key())).rejects.toMatchObject({ code: "FORBIDDEN" });
    const results = await Promise.allSettled([
      applyInventory(owner, id, key()),
      applyInventory(owner, id, key()),
      applyInventory(owner, id, key()),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await stockOf(owner, variantId)).quantity).toBe("7");
    const other = await start(owner);
    await expect(cancelInventory(manager, other.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await cancelInventory(owner, other.id);
    expect((await read(owner, other.id)).status).toBe("CANCELLED");
  });
});
