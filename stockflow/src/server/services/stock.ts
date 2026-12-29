import "server-only";
import { type CostingMethod, Prisma, type StockMovementType, type StockReferenceType } from "@/generated/prisma/client";
import { Dec, type Numeric, dec, roundCost, toPlain } from "@/lib/decimal";
import { type CostLayer, type CostPiece, type StockState, currentUnitCost, issue, receive } from "@/lib/domain/costing";
import { type Currency, rateOf } from "@/lib/domain/currency";
import { formatQuantity, sentence, variantLabel } from "@/lib/format";
import { newId } from "@/lib/id";
import type { StockOperationInput } from "@/lib/schemas/stock";
import { UNIT_INFO } from "@/lib/units";
import { audit } from "@/server/audit";
import { type RequestContext, assertCan, can } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { AppError, invalid, notFound } from "@/server/errors";
import { once } from "@/server/idempotency";
import { inScope } from "@/server/repositories/catalog";
import { evaluateStockAlerts } from "@/server/services/notifications";
import { loadRates } from "@/server/services/rates";

/**
 * Єдине місце, де змінюються залишки. Продаж, повернення, закупівля, списання, переміщення та інвентаризація
 * проходять через applyStock(): вона блокує залишки, рахує собівартість, пише журнал і оновлює баланс.
 */
export interface StockLine {
  warehouseId: string;
  variantId: string;
  type: StockMovementType;
  /** Зі знаком: додатна збільшує залишок. */
  quantity: Numeric;
  /** Повна вартість надходження. Якщо не вказано, береться поточна собівартість. */
  cost?: Numeric | null;
  pieces?: readonly CostPiece[];
  reason?: string | null;
}

export interface StockOperation {
  referenceType: StockReferenceType;
  referenceId?: string | null;
  operationId?: string;
  /** Дозволити мінус, якщо його увімкнув власник. Діє лише для продажу. */
  allowNegative?: boolean;
}

export interface AppliedLine {
  warehouseId: string;
  variantId: string;
  quantity: Dec;
  unitCost: Dec;
  /** Вартість руху без знака. */
  cost: Dec;
  pieces: CostPiece[];
  quantityBefore: Dec;
  quantityAfter: Dec;
}

interface Position {
  state: StockState;
  layers: CostLayer[];
  layersChanged: boolean;
}

type StockKey = Pick<StockLine, "warehouseId" | "variantId">;

const keyOf = (line: StockKey): string => `${line.warehouseId}:${line.variantId}`;

export async function applyStock(
  tx: Tx,
  ctx: RequestContext,
  operation: StockOperation,
  lines: readonly StockLine[],
): Promise<AppliedLine[]> {
  if (lines.length === 0) return [];
  const operationId = operation.operationId ?? newId();
  const { positions, policy } = await lockPositions(tx, ctx, lines);
  const method = policy.costingMethod;
  const negativeAllowed = Boolean(operation.allowNegative && policy.allowNegativeStock);
  if (!negativeAllowed) await assertAvailable(tx, positions, lines);
  const fallback = await fallbackUnitCosts(tx, ctx, positions, lines, negativeAllowed);

  const movements: Prisma.StockMovementCreateManyInput[] = [];
  const applied: AppliedLine[] = [];
  for (const line of lines) {
    const position = positions.get(keyOf(line))!;
    const quantity = dec(line.quantity);
    const before = position.state;
    const base = {
      tenantId: ctx.tenantId,
      warehouseId: line.warehouseId,
      variantId: line.variantId,
      reason: line.reason ?? null,
      referenceType: operation.referenceType,
      referenceId: operation.referenceId ?? null,
      operationId,
      userId: ctx.userId,
    };
    const push = (
      type: StockMovementType,
      change: { quantity: Dec; unitCost: Dec; totalCost: Dec; before: StockState; after: StockState },
      reason = base.reason,
    ) =>
      movements.push({
        ...base,
        type,
        reason,
        quantity: change.quantity.toFixed(),
        unitCost: change.unitCost.toFixed(),
        totalCost: change.totalCost.toFixed(),
        quantityBefore: change.before.quantity.toFixed(),
        quantityAfter: change.after.quantity.toFixed(),
        costBefore: change.before.cost.toFixed(),
        costAfter: change.after.cost.toFixed(),
      });

    if (quantity.greaterThan(0)) {
      const unit = currentUnitCost(before) ?? fallback.get(line.variantId) ?? new Dec(0);
      const cost = line.cost === null || line.cost === undefined ? roundCost(unit.times(quantity)) : dec(line.cost);
      const result = receive(method, before, position.layers, { quantity, cost, pieces: line.pieces });
      const [main, correction] = result.changes;
      push(line.type, main!);
      if (correction) push("ADJUSTMENT", correction, "Уточнення собівартості товару, проданого до надходження");
      Object.assign(position, { state: result.state, layers: result.layers, layersChanged: true });
      applied.push({
        warehouseId: line.warehouseId,
        variantId: line.variantId,
        quantity,
        unitCost: main!.unitCost,
        cost: main!.totalCost,
        pieces: [{ quantity, cost: main!.totalCost }],
        quantityBefore: before.quantity,
        quantityAfter: result.state.quantity,
      });
    } else if (quantity.lessThan(0)) {
      const result = issue(method, before, position.layers, quantity.abs(), fallback.get(line.variantId) ?? 0);
      push(line.type, result.change);
      Object.assign(position, { state: result.state, layers: result.layers, layersChanged: true });
      applied.push({
        warehouseId: line.warehouseId,
        variantId: line.variantId,
        quantity,
        unitCost: result.change.unitCost,
        cost: result.change.totalCost.abs(),
        pieces: result.pieces,
        quantityBefore: before.quantity,
        quantityAfter: result.state.quantity,
      });
    }
  }

  await tx.stockMovement.createMany({ data: movements });
  await saveBalances(tx, positions);
  if (method === "FIFO") await saveLayers(tx, ctx, positions);
  await evaluateStockAlerts(tx, ctx, [...new Set(lines.map((line) => line.variantId))]);
  return applied;
}

interface StockPolicy {
  costingMethod: CostingMethod;
  allowNegativeStock: boolean;
}

/**
 * Правила обліку читаються зі спільним блокуванням, а не з контексту запиту: якщо власник саме зараз змінює
 * метод собівартості, операція дочекається зміни і порахується вже за новим методом.
 */
async function lockPolicy(tx: Tx, ctx: RequestContext): Promise<StockPolicy> {
  const rows = await tx.$queryRaw<{ costing_method: CostingMethod; allow_negative_stock: boolean }[]>`
    SELECT costing_method::text AS costing_method, allow_negative_stock FROM settings WHERE tenant_id = ${ctx.tenantId}::uuid FOR SHARE`;
  const row = rows[0]!;
  return { costingMethod: row.costing_method, allowNegativeStock: row.allow_negative_stock };
}

/**
 * Блокує рядки залишків у сталому порядку, тому дві операції з тими самими товарами чекають одна на одну,
 * а не блокують одна одну навхрест. До кінця транзакції ніхто інший не змінить ці залишки.
 */
async function lockPositions(
  tx: Tx,
  ctx: RequestContext,
  lines: readonly StockKey[],
): Promise<{ positions: Map<string, Position>; policy: StockPolicy }> {
  const policy = await lockPolicy(tx, ctx);
  const keys = [...new Map(lines.map((line) => [keyOf(line), line])).values()].sort((a, b) =>
    keyOf(a) < keyOf(b) ? -1 : 1,
  );
  const warehouses = keys.map((line) => line.warehouseId);
  const variants = keys.map((line) => line.variantId);
  await tx.$executeRaw`
    INSERT INTO stock_balances (tenant_id, warehouse_id, variant_id, updated_at)
    SELECT w.tenant_id, w.id, v.id, now()
    FROM unnest(${warehouses}::uuid[], ${variants}::uuid[]) AS k(w, v)
    JOIN warehouses w ON w.id = k.w JOIN product_variants v ON v.id = k.v
    ORDER BY k.w, k.v
    ON CONFLICT (warehouse_id, variant_id) DO NOTHING`;
  const rows = await tx.$queryRaw<
    { warehouse_id: string; variant_id: string; quantity: Prisma.Decimal; total_cost: Prisma.Decimal }[]
  >`
    SELECT b.warehouse_id, b.variant_id, b.quantity, b.total_cost
    FROM stock_balances b
    JOIN unnest(${warehouses}::uuid[], ${variants}::uuid[]) AS k(w, v) ON b.warehouse_id = k.w AND b.variant_id = k.v
    ORDER BY b.warehouse_id, b.variant_id
    FOR UPDATE OF b`;
  if (rows.length !== keys.length) throw notFound("Товар або склад");

  const positions = new Map<string, Position>(
    rows.map((row) => [
      `${row.warehouse_id}:${row.variant_id}`,
      { state: { quantity: dec(row.quantity), cost: dec(row.total_cost) }, layers: [], layersChanged: false },
    ]),
  );
  if (policy.costingMethod === "FIFO") {
    const layers = await tx.costLayer.findMany({
      where: {
        tenantId: ctx.tenantId,
        remaining: { gt: 0 },
        warehouseId: { in: warehouses },
        variantId: { in: variants },
      },
      orderBy: { seq: "asc" },
    });
    for (const layer of layers) {
      positions.get(keyOf(layer))?.layers.push({
        id: layer.id,
        quantity: dec(layer.quantity),
        remaining: dec(layer.remaining),
        remainingCost: dec(layer.remainingCost),
        unitCost: dec(layer.unitCost),
      });
    }
  }
  return { positions, policy };
}

/** Блокує залишки наперед, коли одна операція змінює їх кількома кроками (обмін, переміщення). */
export async function lockStock(tx: Tx, ctx: RequestContext, keys: readonly StockKey[]): Promise<void> {
  if (keys.length > 0) await lockPositions(tx, ctx, keys);
}

export interface Shortage {
  variantId: string;
  name: string;
  available: string;
  requested: string;
}

async function assertAvailable(tx: Tx, positions: Map<string, Position>, lines: readonly StockLine[]): Promise<void> {
  const running = new Map([...positions].map(([key, position]) => [key, position.state.quantity]));
  const short: { variantId: string; available: Dec; requested: Dec }[] = [];
  for (const line of lines) {
    const key = keyOf(line);
    const next = running.get(key)!.plus(dec(line.quantity));
    if (dec(line.quantity).lessThan(0) && next.lessThan(0)) {
      short.push({ variantId: line.variantId, available: running.get(key)!, requested: dec(line.quantity).abs() });
    }
    running.set(key, next);
  }
  if (short.length === 0) return;

  const variants = await tx.productVariant.findMany({
    where: { id: { in: short.map((item) => item.variantId) } },
    select: {
      id: true,
      color: true,
      size: true,
      model: true,
      configuration: true,
      product: { select: { name: true, unit: true } },
    },
  });
  const details = short.map((item): Shortage & { text: string } => {
    const variant = variants.find((v) => v.id === item.variantId);
    const label = variant ? variantLabel(variant) : "";
    const name = variant ? `${variant.product.name}${label ? ` (${label})` : ""}` : "Товар";
    const available = Dec.max(item.available, 0);
    return {
      variantId: item.variantId,
      name,
      available: available.toFixed(),
      requested: item.requested.toFixed(),
      text: `«${name}»: є ${formatQuantity(available, variant?.product.unit)}, потрібно ${formatQuantity(item.requested, variant?.product.unit)}`,
    };
  });
  throw new AppError(
    "INSUFFICIENT_STOCK",
    sentence(`Недостатньо товару на складі. ${details.map((d) => d.text).join("; ")}`),
    {
      details: details.map(({ text: _text, ...rest }) => rest),
    },
  );
}

/** Остання відома собівартість, коли залишку немає: з журналу, а якщо рухів ще не було, закупівельна ціна картки. */
async function fallbackUnitCosts(
  tx: Tx,
  ctx: RequestContext,
  positions: Map<string, Position>,
  lines: readonly StockLine[],
  negativeAllowed: boolean,
): Promise<Map<string, Dec>> {
  const needed = [
    ...new Set(
      lines
        .filter((line) => {
          const { quantity } = positions.get(keyOf(line))!.state;
          return dec(line.quantity).greaterThan(0)
            ? quantity.isZero() && (line.cost === null || line.cost === undefined)
            : negativeAllowed;
        })
        .map((line) => line.variantId),
    ),
  ];
  return needed.length === 0 ? new Map() : lastKnownUnitCosts(tx, ctx, needed);
}

export async function lastKnownUnitCosts(tx: Tx, ctx: RequestContext, variantIds: string[]): Promise<Map<string, Dec>> {
  const rows = await tx.$queryRaw<
    {
      id: string;
      unit_cost: Prisma.Decimal | null;
      purchase_price: Prisma.Decimal | null;
      purchase_currency: Currency;
    }[]
  >`
    SELECT v.id, last.unit_cost, v.purchase_price, v.purchase_currency::text AS purchase_currency
    FROM product_variants v
    LEFT JOIN LATERAL (
      SELECT m.unit_cost FROM stock_movements m
      WHERE m.tenant_id = v.tenant_id AND m.variant_id = v.id AND m.quantity <> 0
      ORDER BY m.seq DESC LIMIT 1
    ) last ON true
    WHERE v.id = ANY(${variantIds}::uuid[])`;
  const rates = rows.some((row) => row.unit_cost === null && row.purchase_price !== null)
    ? await loadRates(tx, ctx)
    : {};
  return new Map(
    rows.map((row) => {
      if (row.unit_cost !== null) return [row.id, dec(row.unit_cost)];
      if (row.purchase_price === null) return [row.id, new Dec(0)];
      const known =
        row.purchase_currency === ctx.settings.baseCurrency || dec(rates[row.purchase_currency]).greaterThan(0);
      return [row.id, known ? dec(row.purchase_price).times(rateOf(rates, row.purchase_currency)) : new Dec(0)];
    }),
  );
}

async function saveBalances(tx: Tx, positions: Map<string, Position>): Promise<void> {
  const values = [...positions].map(([key, { state }]) => {
    const [warehouseId, variantId] = key.split(":") as [string, string];
    return Prisma.sql`(${warehouseId}::uuid, ${variantId}::uuid, ${toPlain(state.quantity)}::numeric, ${toPlain(state.cost)}::numeric)`;
  });
  await tx.$executeRaw`
    UPDATE stock_balances b SET quantity = k.quantity, total_cost = k.cost, updated_at = now()
    FROM (VALUES ${Prisma.join(values)}) AS k(warehouse_id, variant_id, quantity, cost)
    WHERE b.warehouse_id = k.warehouse_id AND b.variant_id = k.variant_id`;
}

async function saveLayers(tx: Tx, ctx: RequestContext, positions: Map<string, Position>): Promise<void> {
  const updates: Prisma.Sql[] = [];
  const created: Prisma.CostLayerCreateManyInput[] = [];
  for (const [key, { layers, layersChanged }] of positions) {
    if (!layersChanged) continue;
    const [warehouseId, variantId] = key.split(":") as [string, string];
    for (const layer of layers) {
      if (layer.id)
        updates.push(
          Prisma.sql`(${layer.id}::uuid, ${toPlain(layer.remaining)}::numeric, ${toPlain(layer.remainingCost)}::numeric)`,
        );
      else {
        created.push({
          tenantId: ctx.tenantId,
          warehouseId,
          variantId,
          quantity: layer.quantity.toFixed(),
          remaining: layer.remaining.toFixed(),
          remainingCost: layer.remainingCost.toFixed(),
          unitCost: layer.unitCost.toFixed(),
        });
      }
    }
  }
  if (updates.length > 0) {
    await tx.$executeRaw`
      UPDATE cost_layers l SET remaining = k.remaining, remaining_cost = k.cost
      FROM (VALUES ${Prisma.join(updates)}) AS k(id, remaining, cost)
      WHERE l.id = k.id AND (l.remaining <> k.remaining OR l.remaining_cost <> k.cost)`;
  }
  if (created.length > 0) await tx.costLayer.createMany({ data: created });
}

/** Перевіряє, що кількість підходить одиниці виміру: півтори штуки не буває, півтора кілограма буває. */
export function assertQuantityFitsUnit(quantity: Numeric, unit: keyof typeof UNIT_INFO, name: string): void {
  if (!UNIT_INFO[unit].fractional && !dec(quantity).isInteger()) {
    throw invalid(`«${name}» обліковується цілими одиницями (${UNIT_INFO[unit].short}).`);
  }
}

export async function assertWarehouse(tx: Tx, id: string | null | undefined): Promise<{ id: string; name: string }> {
  const warehouse = id
    ? await tx.warehouse.findFirst({ where: { id, archivedAt: null }, select: { id: true, name: true } })
    : await tx.warehouse.findFirst({ where: { isDefault: true }, select: { id: true, name: true } });
  if (!warehouse) throw notFound("Склад");
  return warehouse;
}

const REASON_DEFAULT = { TRANSFER: "Переміщення між складами" };

/** Ручні складські операції: надходження без закупівлі, списання, коригування, переміщення. */
export async function stockOperation(ctx: RequestContext, input: StockOperationInput, operationKey: string) {
  assertCan(ctx, input.type === "TRANSFER" ? "stock.transfer" : "stock.adjust");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: `stock.${input.type}`, request: input }, async () => {
      const warehouse = await assertWarehouse(tx, input.warehouseId);
      const variants = await tx.productVariant.findMany({
        where: { id: { in: input.items.map((item) => item.variantId) }, archivedAt: null, product: inScope(ctx) },
        select: { id: true, sku: true, product: { select: { name: true, unit: true } } },
      });
      const variantOf = (id: string) => {
        const variant = variants.find((v) => v.id === id);
        if (!variant) throw notFound("Товар");
        return variant;
      };

      const lines: StockLine[] = [];
      let summary: string;
      if (input.type === "ADJUSTMENT") {
        const { positions: current } = await lockPositions(
          tx,
          ctx,
          input.items.map((item) => ({ warehouseId: warehouse.id, variantId: item.variantId })),
        );
        for (const item of input.items) {
          const variant = variantOf(item.variantId);
          assertQuantityFitsUnit(item.actualQuantity, variant.product.unit, variant.product.name);
          const difference = dec(item.actualQuantity).minus(
            current.get(`${warehouse.id}:${item.variantId}`)!.state.quantity,
          );
          if (!difference.isZero())
            lines.push({
              warehouseId: warehouse.id,
              variantId: item.variantId,
              type: "ADJUSTMENT",
              quantity: difference,
              reason: input.reason,
            });
        }
        if (lines.length === 0) throw invalid("Кількість уже збігається з обліковою, коригувати нічого.");
        summary = `Коригування залишків, склад «${warehouse.name}»: ${input.reason}`;
      } else {
        for (const item of input.items) {
          const variant = variantOf(item.variantId);
          assertQuantityFitsUnit(item.quantity, variant.product.unit, variant.product.name);
        }
        if (input.type === "RECEIPT") {
          // Хто не бачить закупівельних цін, той і не задає їх: товар стає на облік за поточною собівартістю.
          const setsCost = can(ctx, "costs.view");
          for (const item of input.items) {
            lines.push({
              warehouseId: warehouse.id,
              variantId: item.variantId,
              type: "RECEIPT",
              quantity: item.quantity,
              reason: input.reason,
              cost: setsCost && item.unitCost !== null ? roundCost(dec(item.unitCost).times(dec(item.quantity))) : null,
            });
          }
          summary = `Надходження без закупівлі, склад «${warehouse.name}»: ${input.reason}`;
        } else if (input.type === "WRITE_OFF") {
          for (const item of input.items) {
            lines.push({
              warehouseId: warehouse.id,
              variantId: item.variantId,
              type: "WRITE_OFF",
              quantity: dec(item.quantity).negated(),
              reason: input.reason,
            });
          }
          summary = `Списання, склад «${warehouse.name}»: ${input.reason}`;
        } else {
          return transfer(tx, ctx, input, warehouse, operationKey);
        }
      }

      const applied = await applyStock(tx, ctx, { referenceType: "MANUAL", operationId: operationKey }, lines);
      await audit(tx, ctx, {
        action: `stock.${input.type.toLowerCase()}`,
        entityType: "stock_operation",
        entityId: operationKey,
        summary,
        changes: applied.map((line) => ({
          sku: variantOf(line.variantId).sku,
          before: line.quantityBefore.toFixed(),
          after: line.quantityAfter.toFixed(),
        })),
      });
      return { operationId: operationKey, lines: applied.length };
    }),
  );
}

async function transfer(
  tx: Tx,
  ctx: RequestContext,
  input: Extract<StockOperationInput, { type: "TRANSFER" }>,
  from: { id: string; name: string },
  operationId: string,
) {
  const to = await assertWarehouse(tx, input.toWarehouseId);
  // Залишки обох складів блокуються одразу, тому зустрічне переміщення не створить взаємного блокування.
  await lockStock(
    tx,
    ctx,
    input.items.flatMap((item) => [from, to].map((w) => ({ warehouseId: w.id, variantId: item.variantId }))),
  );
  const reason = input.reason ?? REASON_DEFAULT.TRANSFER;
  const reference: StockOperation = { referenceType: "TRANSFER", referenceId: operationId, operationId };
  const issued = await applyStock(
    tx,
    ctx,
    reference,
    input.items.map((item) => ({
      warehouseId: from.id,
      variantId: item.variantId,
      type: "TRANSFER",
      quantity: dec(item.quantity).negated(),
      reason: `${reason}: до «${to.name}»`,
    })),
  );
  await applyStock(
    tx,
    ctx,
    reference,
    issued.map((line) => ({
      warehouseId: to.id,
      variantId: line.variantId,
      type: "TRANSFER",
      quantity: line.quantity.abs(),
      cost: line.cost,
      pieces: line.pieces,
      reason: `${reason}: з «${from.name}»`,
    })),
  );
  await audit(tx, ctx, {
    action: "stock.transfer",
    entityType: "stock_operation",
    entityId: operationId,
    summary: `Переміщення зі складу «${from.name}» до «${to.name}»: позицій ${input.items.length}`,
  });
  return { operationId, lines: input.items.length };
}
