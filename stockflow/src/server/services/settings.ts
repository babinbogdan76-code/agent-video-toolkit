import "server-only";
import type { z } from "zod";
import { type CostingMethod, Prisma } from "@/generated/prisma/client";
import { COSTING_LABELS } from "@/lib/labels";
import { variantLabel } from "@/lib/format";
import type { NotificationSettingsInput, organizationSettingsSchema } from "@/lib/schemas/settings";
import type { warehouseSchema } from "@/lib/schemas/stock";
import { json } from "@/server/api/json";
import { audit, diffFields } from "@/server/audit";
import { type RequestContext, assertCan } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { AppError, conflict, notFound } from "@/server/errors";
import { evaluateStockAlerts, notify } from "@/server/services/notifications";

export function assertOwner(ctx: RequestContext): void {
  if (ctx.roleKey !== "OWNER") throw new AppError("FORBIDDEN", "Цю дію може виконати лише власник організації.");
}

export async function updateOrganization(ctx: RequestContext, input: z.output<typeof organizationSettingsSchema>) {
  assertCan(ctx, "settings.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const organization = await tx.organization.findFirstOrThrow({ include: { settings: true } });
    // Продаж у мінус впливає на достовірність обліку, тому рішення лише за власником.
    if (input.allowNegativeStock !== organization.settings!.allowNegativeStock) assertOwner(ctx);
    const settings = { timezone: input.timezone, allowNegativeStock: input.allowNegativeStock };
    await tx.organization.update({ where: { id: ctx.tenantId }, data: { name: input.name }, select: { id: true } });
    await tx.settings.update({ where: { tenantId: ctx.tenantId }, data: settings, select: { tenantId: true } });
    const changes = diffFields(
      { name: organization.name, ...organization.settings },
      { name: input.name, ...settings },
    );
    if (changes)
      await audit(tx, ctx, {
        action: "settings.organization",
        entityType: "settings",
        entityId: ctx.tenantId,
        summary: "Змінено налаштування організації",
        changes,
      });
    return { ok: true };
  });
}

export async function updateNotificationSettings(ctx: RequestContext, input: NotificationSettingsInput) {
  assertCan(ctx, "settings.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const before = await tx.settings.findFirstOrThrow();
    await tx.settings.update({ where: { tenantId: ctx.tenantId }, data: input, select: { tenantId: true } });
    const changes = diffFields(before, input);
    if (changes)
      await audit(tx, ctx, {
        action: "settings.notifications",
        entityType: "settings",
        entityId: ctx.tenantId,
        summary: "Змінено налаштування сповіщень",
        changes,
      });
    return { ok: true };
  });
}

export const getSettings = async (tx: Tx) => json(await tx.settings.findFirstOrThrow());
export type SettingsDetails = Awaited<ReturnType<typeof getSettings>>;

/**
 * Зміна методу собівартості. Виняткове блокування рядка налаштувань чекає завершення всіх складських операцій
 * і не пускає нових. Уже проведені продажі не перераховуються: їхня собівартість зафіксована.
 *
 * Перехід на FIFO: поточний залишок стає однією партією за своєю середньою вартістю.
 * Перехід на середньозважену: відкриті партії закриваються, а вартість залишку лишається тією самою.
 */
export async function switchCostingMethod(ctx: RequestContext, method: CostingMethod) {
  assertOwner(ctx);
  return withTenant(
    ctx.tenantId,
    async (tx) => {
      const rows = await tx.$queryRaw<
        { costing_method: CostingMethod }[]
      >`SELECT costing_method::text AS costing_method FROM settings WHERE tenant_id = ${ctx.tenantId}::uuid FOR UPDATE`;
      const before = rows[0]!.costing_method;
      if (before === method) throw conflict("Цей метод уже використовується.");
      if ((await mismatches(tx, ctx)).length > 0) {
        throw conflict(
          "Залишки не збігаються з журналом. Спочатку відкрийте «Перевірка обліку» і усуньте розбіжності.",
        );
      }
      const affected =
        method === "FIFO"
          ? await tx.$executeRaw`
              INSERT INTO cost_layers (id, tenant_id, warehouse_id, variant_id, quantity, remaining, remaining_cost, unit_cost)
              SELECT gen_random_uuid(), tenant_id, warehouse_id, variant_id, quantity, quantity, total_cost, ROUND(total_cost / quantity, 6)
              FROM stock_balances WHERE tenant_id = ${ctx.tenantId}::uuid AND quantity > 0 ORDER BY warehouse_id, variant_id`
          : await tx.$executeRaw`UPDATE cost_layers SET remaining = 0, remaining_cost = 0 WHERE tenant_id = ${ctx.tenantId}::uuid AND remaining > 0`;
      await tx.settings.update({
        where: { tenantId: ctx.tenantId },
        data: { costingMethod: method, costingMethodChangedAt: new Date() },
        select: { tenantId: true },
      });
      const summary = `Метод собівартості змінено: «${COSTING_LABELS[before]}» на «${COSTING_LABELS[method]}»`;
      await audit(tx, ctx, {
        action: "settings.costing",
        entityType: "settings",
        entityId: ctx.tenantId,
        summary,
        changes: { method: { before, after: method }, positions: affected },
      });
      await notify(tx, ctx, [
        {
          type: "SYSTEM",
          severity: "WARNING",
          title: "Змінено метод собівартості",
          body: `${summary}. Попередні продажі не перераховано.`,
          link: "/settings/costing",
          permission: "settings.manage",
          key: `costing:${Date.now()}`,
        },
      ]);
      return { ok: true };
    },
    { timeout: 120_000 },
  );
}

const mismatches = (tx: Tx, ctx: RequestContext) =>
  tx.$queryRaw<
    {
      warehouse_id: string;
      variant_id: string;
      balance_quantity: Prisma.Decimal;
      journal_quantity: Prisma.Decimal;
      balance_cost: Prisma.Decimal;
      journal_cost: Prisma.Decimal;
    }[]
  >`
    SELECT * FROM sf_stock_mismatches(${ctx.tenantId}::uuid)`;

/**
 * Перевірка обліку. Журнал рухів є джерелом істини: із ним звіряються залишки, з рядками чеків звіряються
 * підсумки, а з оплатами звіряються суми чеків. У справній системі всі переліки порожні.
 */
export async function checkIntegrity(ctx: RequestContext) {
  assertCan(ctx, "settings.manage");
  return withTenant(
    ctx.tenantId,
    async (tx) => {
      const stock = await mismatches(tx, ctx);
      const variants = await tx.productVariant.findMany({
        where: { id: { in: stock.map((row) => row.variant_id) } },
        select: {
          id: true,
          sku: true,
          color: true,
          size: true,
          model: true,
          configuration: true,
          product: { select: { name: true } },
        },
      });
      const warehouses = await tx.warehouse.findMany({ select: { id: true, name: true } });
      const tenant = Prisma.sql`${ctx.tenantId}::uuid`;
      const checks = await tx.$queryRaw<
        {
          movements: number;
          balances: number;
          sales: number;
          layers: number;
          sale_totals: number;
          sale_payments: number;
          returns: number;
        }[]
      >`
        SELECT
          (SELECT COUNT(*) FROM stock_movements WHERE tenant_id = ${tenant})::int AS movements,
          (SELECT COUNT(*) FROM stock_balances WHERE tenant_id = ${tenant})::int AS balances,
          (SELECT COUNT(*) FROM sales WHERE tenant_id = ${tenant})::int AS sales,
          (SELECT COUNT(*) FROM stock_balances b JOIN settings s ON s.tenant_id = b.tenant_id AND s.costing_method = 'FIFO'
            LEFT JOIN LATERAL (SELECT COALESCE(SUM(remaining), 0) AS quantity, COALESCE(SUM(remaining_cost), 0) AS cost FROM cost_layers l
              WHERE l.tenant_id = b.tenant_id AND l.warehouse_id = b.warehouse_id AND l.variant_id = b.variant_id) l ON true
            WHERE b.tenant_id = ${tenant} AND (GREATEST(b.quantity, 0) <> l.quantity OR (b.quantity > 0 AND b.total_cost <> l.cost)))::int AS layers,
          (SELECT COUNT(*) FROM sales s JOIN LATERAL (SELECT SUM(total) AS total, SUM(cost_total) AS cost, SUM(returned_total) AS returned FROM sale_items i WHERE i.tenant_id = s.tenant_id AND i.sale_id = s.id) i ON true
            WHERE s.tenant_id = ${tenant} AND (s.total <> i.total OR s.cost_total <> i.cost OR s.returned_total <> i.returned))::int AS sale_totals,
          (SELECT COUNT(*) FROM sales s WHERE s.tenant_id = ${tenant} AND s.total <> COALESCE((SELECT SUM(p.amount) FROM payments p
            WHERE p.tenant_id = s.tenant_id AND p.sale_id = s.id AND p.kind = 'SALE' AND p.voided_at IS NULL), 0))::int AS sale_payments,
          (SELECT COUNT(*) FROM returns r WHERE r.tenant_id = ${tenant} AND r.total <> COALESCE((SELECT SUM(p.amount) FROM payments p
            WHERE p.tenant_id = r.tenant_id AND p.return_id = r.id AND p.kind = 'SALE_REFUND' AND p.voided_at IS NULL), 0))::int AS returns`;
      const row = checks[0]!;
      return json({
        checkedAt: new Date(),
        counts: { movements: row.movements, balances: row.balances, sales: row.sales },
        stock: stock.map((item) => {
          const variant = variants.find((v) => v.id === item.variant_id);
          return {
            ...item,
            name: variant
              ? [variant.product.name, variantLabel(variant)].filter(Boolean).join(", ")
              : "Невідомий товар",
            sku: variant?.sku ?? "",
            warehouse: warehouses.find((w) => w.id === item.warehouse_id)?.name ?? "",
          };
        }),
        layers: row.layers,
        saleTotals: row.sale_totals,
        salePayments: row.sale_payments,
        returnPayments: row.returns,
      });
    },
    { timeout: 60_000 },
  );
}
export type IntegrityReport = Awaited<ReturnType<typeof checkIntegrity>>;

/** Відновлює залишки з журналу рухів. Сам журнал не змінюється ніколи. */
export async function rebuildBalances(ctx: RequestContext) {
  assertOwner(ctx);
  return withTenant(
    ctx.tenantId,
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS ok FROM settings WHERE tenant_id = ${ctx.tenantId}::uuid FOR UPDATE`;
      const broken = await mismatches(tx, ctx);
      if (broken.length === 0) return { fixed: 0 };
      for (const row of broken) {
        await tx.stockBalance.upsert({
          where: { warehouseId_variantId: { warehouseId: row.warehouse_id, variantId: row.variant_id } },
          create: {
            tenantId: ctx.tenantId,
            warehouseId: row.warehouse_id,
            variantId: row.variant_id,
            quantity: row.journal_quantity,
            totalCost: row.journal_cost,
          },
          update: { quantity: row.journal_quantity, totalCost: row.journal_cost },
        });
      }
      await evaluateStockAlerts(tx, ctx, [...new Set(broken.map((row) => row.variant_id))]);
      await audit(tx, ctx, {
        action: "stock.rebuild",
        entityType: "settings",
        entityId: ctx.tenantId,
        summary: `Залишки відновлено з журналу рухів, позицій: ${broken.length}`,
        changes: broken.slice(0, 200).map((row) => ({
          variantId: row.variant_id,
          warehouseId: row.warehouse_id,
          before: String(row.balance_quantity),
          after: String(row.journal_quantity),
        })),
      });
      return { fixed: broken.length };
    },
    { timeout: 120_000 },
  );
}

type WarehouseInput = z.output<typeof warehouseSchema>;

export async function createWarehouse(ctx: RequestContext, input: WarehouseInput) {
  assertCan(ctx, "settings.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const warehouse = await tx.warehouse.create({
      data: { ...input, tenantId: ctx.tenantId },
      select: { id: true, name: true },
    });
    await audit(tx, ctx, {
      action: "warehouse.create",
      entityType: "warehouse",
      entityId: warehouse.id,
      summary: `Додано склад «${input.name}»`,
    });
    return warehouse;
  });
}

export async function updateWarehouse(ctx: RequestContext, id: string, input: WarehouseInput) {
  assertCan(ctx, "settings.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const before = await tx.warehouse.findFirst({ where: { id } });
    if (!before) throw notFound("Склад");
    await tx.warehouse.update({ where: { id }, data: input, select: { id: true } });
    const changes = diffFields(before, input);
    if (changes)
      await audit(tx, ctx, {
        action: "warehouse.update",
        entityType: "warehouse",
        entityId: id,
        summary: `Змінено склад «${input.name}»`,
        changes,
      });
    return { id };
  });
}

/** Основний склад використовується для продажу та початкових залишків, коли інший не обрано. */
export async function makeDefaultWarehouse(ctx: RequestContext, id: string) {
  assertCan(ctx, "settings.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const warehouse = await tx.warehouse.findFirst({
      where: { id, archivedAt: null },
      select: { name: true, isDefault: true },
    });
    if (!warehouse) throw notFound("Склад");
    if (warehouse.isDefault) return { id };
    await tx.warehouse.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    await tx.warehouse.update({ where: { id }, data: { isDefault: true }, select: { id: true } });
    await audit(tx, ctx, {
      action: "warehouse.default",
      entityType: "warehouse",
      entityId: id,
      summary: `Основним складом став «${warehouse.name}»`,
    });
    return { id };
  });
}

/** Порожній склад без операцій видаляється, з історією переходить в архів. */
export async function removeWarehouse(ctx: RequestContext, id: string) {
  assertCan(ctx, "settings.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const warehouse = await tx.warehouse.findFirst({ where: { id }, select: { name: true, isDefault: true } });
    if (!warehouse) throw notFound("Склад");
    if (warehouse.isDefault) throw conflict("Основний склад видалити не можна. Спочатку зробіть основним інший.");
    if (
      await tx.stockBalance.findFirst({ where: { warehouseId: id, quantity: { not: 0 } }, select: { variantId: true } })
    ) {
      throw conflict("На складі ще є товар. Перемістіть його на інший склад або спишіть.");
    }
    if (
      await tx.inventoryCount.findFirst({ where: { warehouseId: id, status: "IN_PROGRESS" }, select: { id: true } })
    ) {
      throw conflict("На складі триває інвентаризація. Спочатку завершіть або скасуйте її.");
    }
    if (
      await tx.purchase.findFirst({
        where: { warehouseId: id, status: { in: ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED"] } },
        select: { id: true },
      })
    ) {
      throw conflict("На цей склад очікується закупівля. Спочатку отримайте або скасуйте її.");
    }
    const used =
      (await tx.stockBalance.findFirst({ where: { warehouseId: id }, select: { variantId: true } })) ??
      (await tx.purchase.findFirst({ where: { warehouseId: id }, select: { id: true } })) ??
      (await tx.inventoryCount.findFirst({ where: { warehouseId: id }, select: { id: true } }));
    if (used) await tx.warehouse.update({ where: { id }, data: { archivedAt: new Date() }, select: { id: true } });
    else await tx.warehouse.delete({ where: { id }, select: { id: true } });
    await audit(tx, ctx, {
      action: used ? "warehouse.archive" : "warehouse.delete",
      entityType: "warehouse",
      entityId: id,
      summary: `${used ? "Архівовано" : "Видалено"} склад «${warehouse.name}»`,
    });
    return { archived: Boolean(used) };
  });
}
