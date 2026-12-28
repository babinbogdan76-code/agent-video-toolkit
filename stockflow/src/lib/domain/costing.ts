import { Dec, type Numeric, dec, maxDec, minDec, roundCost, roundUnitCost, sum } from "@/lib/decimal";
import { DomainError } from "@/lib/domain/error";

/**
 * Облік собівартості. Чисті функції без доступу до бази: той самий код рахує продаж, повернення, списання,
 * переміщення та інвентаризацію, тому правила не можуть розійтися.
 *
 * Залишок зберігає кількість і повну вартість. Середня ціна є похідною, тож похибка округлення не
 * накопичується: коли товар закінчується, вартість залишку стає рівно нулем.
 */
export type CostingMethod = "WEIGHTED_AVERAGE" | "FIFO";

export interface StockState {
  quantity: Dec;
  cost: Dec;
}

/** Партія для FIFO. Порядок у масиві відповідає порядку надходження. */
export interface CostLayer {
  /** null, доки партію не збережено в базі. */
  id: string | null;
  quantity: Dec;
  remaining: Dec;
  remainingCost: Dec;
  unitCost: Dec;
}

export interface StockChange {
  /** Зі знаком: додатна для надходження, від'ємна для вибуття, нуль для корекції самої вартості. */
  quantity: Dec;
  unitCost: Dec;
  totalCost: Dec;
  before: StockState;
  after: StockState;
}

export interface CostPiece {
  quantity: Dec;
  cost: Dec;
}

export const emptyState = (): StockState => ({ quantity: new Dec(0), cost: new Dec(0) });

/** Собівартість одиниці в поточному залишку або null, якщо залишку немає. */
export const currentUnitCost = (state: StockState): Dec | null =>
  state.quantity.isZero() ? null : roundUnitCost(state.cost.div(state.quantity));

export interface ReceiveInput {
  quantity: Numeric;
  /** Повна вартість надходження в базовій валюті. */
  cost: Numeric;
  /** Партії, з яких складається надходження (для переміщення між складами за FIFO). */
  pieces?: readonly CostPiece[];
}

/**
 * Надходження товару.
 *
 * Якщо залишок був від'ємним, частину товару вже продано за орієнтовною собівартістю. Різницю між нею та
 * фактичною ціною показує окрема зміна з нульовою кількістю: вона потрапляє у прибуток того дня, коли стала
 * відомою, а проведені чеки не змінюються.
 */
export function receive(
  method: CostingMethod,
  state: StockState,
  layers: readonly CostLayer[],
  input: ReceiveInput,
): { changes: StockChange[]; state: StockState; layers: CostLayer[] } {
  const quantity = dec(input.quantity);
  const cost = roundCost(input.cost);
  if (quantity.lessThanOrEqualTo(0)) throw new DomainError("Кількість надходження має бути більшою за нуль.");
  if (cost.isNegative()) throw new DomainError("Вартість надходження не може бути від'ємною.");

  const received: StockState = { quantity: state.quantity.plus(quantity), cost: state.cost.plus(cost) };
  const changes: StockChange[] = [
    { quantity, unitCost: roundUnitCost(cost.div(quantity)), totalCost: cost, before: state, after: received },
  ];
  let after = received;

  if (state.quantity.isNegative()) {
    const target = received.quantity.isZero()
      ? new Dec(0)
      : received.quantity.isPositive()
        ? roundCost(cost.times(received.quantity).div(quantity))
        : roundCost(state.cost.times(received.quantity).div(state.quantity));
    const variance = target.minus(received.cost);
    if (!variance.isZero()) {
      after = { quantity: received.quantity, cost: target };
      changes.push({ quantity: new Dec(0), unitCost: new Dec(0), totalCost: variance, before: received, after });
    }
  }

  const nextLayers = layers.map((layer) => ({ ...layer }));
  if (method === "FIFO" && after.quantity.isPositive() && !after.quantity.isZero()) {
    const pieces: readonly CostPiece[] =
      state.quantity.isNegative() || !input.pieces?.length
        ? [state.quantity.isNegative() ? { quantity: after.quantity, cost: after.cost } : { quantity, cost }]
        : input.pieces;
    for (const piece of pieces) {
      nextLayers.push({
        id: null,
        quantity: piece.quantity,
        remaining: piece.quantity,
        remainingCost: piece.cost,
        unitCost: roundUnitCost(piece.cost.div(piece.quantity)),
      });
    }
  }
  return { changes, state: after, layers: nextLayers };
}

/**
 * Вибуття товару: продаж, списання, переміщення, недостача.
 *
 * Чи дозволено залишку стати від'ємним, вирішує викликач. Якщо дозволено, товар понад залишок списується за
 * останньою відомою собівартістю.
 */
export function issue(
  method: CostingMethod,
  state: StockState,
  layers: readonly CostLayer[],
  requested: Numeric,
  fallbackUnitCost: Numeric = 0,
): { change: StockChange; state: StockState; layers: CostLayer[]; pieces: CostPiece[] } {
  const quantity = dec(requested);
  if (quantity.lessThanOrEqualTo(0)) throw new DomainError("Кількість має бути більшою за нуль.");

  const available = maxDec(state.quantity, new Dec(0));
  const fromStock = minDec(available, quantity);
  const beyond = quantity.minus(fromStock);
  const nextLayers = layers.map((layer) => ({ ...layer }));
  const pieces: CostPiece[] = [];

  if (fromStock.isPositive() && !fromStock.isZero()) {
    if (method === "FIFO") {
      let need = fromStock;
      for (const layer of nextLayers) {
        if (need.isZero()) break;
        if (layer.remaining.isZero()) continue;
        const take = minDec(layer.remaining, need);
        const cost = take.equals(layer.remaining)
          ? layer.remainingCost
          : roundCost(layer.remainingCost.times(take).div(layer.remaining));
        layer.remaining = layer.remaining.minus(take);
        layer.remainingCost = layer.remainingCost.minus(cost);
        need = need.minus(take);
        pieces.push({ quantity: take, cost });
      }
      if (!need.isZero()) throw new Error("Партії FIFO не збігаються із залишком: запустіть перевірку обліку.");
    } else {
      const cost = fromStock.equals(state.quantity)
        ? state.cost
        : roundCost(state.cost.times(fromStock).div(state.quantity));
      pieces.push({ quantity: fromStock, cost });
    }
  }

  if (!beyond.isZero()) {
    const unit =
      method === "FIFO" && layers.length > 0
        ? layers[layers.length - 1]!.unitCost
        : (currentUnitCost(state) ?? dec(fallbackUnitCost));
    pieces.push({ quantity: beyond, cost: roundCost(unit.times(beyond)) });
  }

  const cost = sum(pieces.map((piece) => piece.cost));
  const after: StockState = { quantity: state.quantity.minus(quantity), cost: state.cost.minus(cost) };
  return {
    change: {
      quantity: quantity.negated(),
      unitCost: roundUnitCost(cost.div(quantity)),
      totalCost: cost.negated(),
      before: state,
      after,
    },
    state: after,
    layers: nextLayers,
    pieces,
  };
}
