import { describe, expect, it } from "vitest";
import { Dec, type Numeric, dec, sum } from "@/lib/decimal";
import type { CostingMethod } from "@/lib/domain/costing";
import { resolvePeriod } from "@/lib/period";
import { expenseSchema } from "@/lib/schemas/finance";
import { inventoryCountSchema, stockOperationSchema } from "@/lib/schemas/stock";
import { db } from "@/server/db/client";
import { cashFlow, categoryProfit, obligations, productProfit, profitReport } from "@/server/repositories/reports";
import { stockTotals } from "@/server/repositories/stock";
import { createExpense, listExpenseCategories } from "@/server/services/expenses";
import { applyInventory, countItem, startInventory } from "@/server/services/inventory";
import { closePurchase, receivePurchase } from "@/server/services/purchases";
import { checkIntegrity, createWarehouse, switchCostingMethod } from "@/server/services/settings";
import { stockOperation } from "@/server/services/stock";
import { today } from "../support/dates";
import { seeded } from "../support/random";
import {
  addProduct,
  createOrg,
  defaultWarehouse,
  giveBack,
  inTenant,
  key,
  orderPurchase,
  payPurchase,
  sell,
} from "./support/factory";

/**
 * Довгі випадкові послідовності операцій на справжній базі. Поруч той самий облік ведеться «на папері»: окремо від
 * коду застосунку й найпростішим способом. Після кожної операції кількість і вартість на складах мають збігатися до
 * останнього знака, а наприкінці збігаються звіт про прибуток, рух грошей і борг постачальникам.
 *
 * Номер послідовності є в назві тесту, тому розбіжність можна повторити. Довша перевірка:
 *   LEDGER_FROM=100 LEDGER_RUNS=20 LEDGER_STEPS=120 npx vitest run tests/integration/ledger.test.ts
 */
const FROM = Number(process.env.LEDGER_FROM ?? 1);
const RUNS = Number(process.env.LEDGER_RUNS ?? 3);
const STEPS = Number(process.env.LEDGER_STEPS ?? 60);
const seeds = Array.from({ length: RUNS }, (_, index) => FROM + index);

interface Lot {
  quantity: Dec;
  cost: Dec;
}
const together = (lots: readonly Lot[]): Lot => ({
  quantity: sum(lots.map((lot) => lot.quantity)),
  cost: sum(lots.map((lot) => lot.cost)),
});
/** Собівартість, якої папір знати не може: застосунок бере останню відому ціну. */
const UNKNOWN = new Dec(NaN);

/** Частка суми, яка припадає на перші `part` одиниць із `whole`. Остання частина забирає весь залишок. */
const share = (value: Dec, part: Dec, whole: Dec, digits: number): Dec =>
  part.equals(whole) ? value : value.times(part).div(whole).toDecimalPlaces(digits);
const between = (value: Dec, from: Dec, to: Dec, whole: Dec, digits: number): Dec =>
  share(value, to, whole, digits).minus(share(value, from, whole, digits));

/**
 * Склад на папері. За FIFO партії лежать окремо, за середньою собівартістю все змішано в одну. Продане без залишку
 * записано боргом: його закриває найближче надходження, а на полиці лишається тільки частка вартості решти товару.
 */
class Paper {
  readonly shelves = new Map<string, Lot[]>();
  readonly owed = new Map<string, Dec>();
  constructor(public method: CostingMethod) {}

  private debt = (shelf: string): Dec => this.owed.get(shelf) ?? dec(0);

  on(shelf: string): Lot {
    const { quantity, cost } = together(this.shelves.get(shelf) ?? []);
    const debt = this.debt(shelf);
    return debt.isZero() ? { quantity, cost } : { quantity: quantity.minus(debt), cost: UNKNOWN };
  }

  put(shelf: string, lots: readonly Lot[]): void {
    const debt = this.debt(shelf);
    if (debt.isZero()) {
      const all = [...(this.shelves.get(shelf) ?? []), ...lots];
      this.shelves.set(shelf, this.method === "FIFO" ? all : [together(all)]);
      return;
    }
    const { quantity, cost } = together(lots);
    const rest = quantity.minus(debt);
    this.owed.set(shelf, Dec.max(rest.negated(), 0));
    if (rest.greaterThan(0)) this.shelves.set(shelf, [{ quantity: rest, cost: share(cost, rest, quantity, 4) }]);
  }

  take(shelf: string, quantity: Dec): Lot[] {
    let need = quantity;
    const taken: Lot[] = [];
    const left: Lot[] = [];
    for (const lot of this.shelves.get(shelf) ?? []) {
      const part = Dec.min(need, lot.quantity);
      const cost = share(lot.cost, part, lot.quantity, 4);
      if (!part.isZero()) taken.push({ quantity: part, cost });
      if (!part.equals(lot.quantity)) left.push({ quantity: lot.quantity.minus(part), cost: lot.cost.minus(cost) });
      need = need.minus(part);
    }
    this.shelves.set(shelf, left);
    if (!need.isZero()) {
      this.owed.set(shelf, this.debt(shelf).plus(need));
      taken.push({ quantity: need, cost: UNKNOWN });
    }
    return taken;
  }

  /** Вартість, якої папір не знав, він переписує із застосунку і далі знову рахує сам. */
  learn(shelf: string, cost: Dec): void {
    const lots = this.shelves.get(shelf) ?? [];
    if (together(lots).cost.isNaN()) this.shelves.set(shelf, [{ quantity: together(lots).quantity, cost }]);
  }

  switchTo(method: CostingMethod): void {
    this.method = method;
    for (const [shelf, lots] of this.shelves) this.shelves.set(shelf, lots.length > 0 ? [together(lots)] : []);
  }
}

interface Product {
  variantId: string;
  price: string;
  byWeight: boolean;
}
interface SoldLine {
  itemId: string;
  product: Product;
  sold: Dec;
  total: Dec;
  cost: Dec;
  returned: Dec;
}
interface Sale {
  id: string;
  warehouse: string;
  lines: SoldLine[];
}
interface OrderLine {
  itemId: string;
  product: Product;
  ordered: Dec;
  received: Dec;
  landed: Dec;
}
interface Order {
  id: string;
  currency: "UAH" | "USD" | "CNY";
  rate: string;
  open: boolean;
  paid: Dec;
  lines: OrderLine[];
}
interface Count {
  id: string;
  warehouse: string;
  items: { product: Product; difference: Dec }[];
}

const RATES = { UAH: "1", USD: "41.2537", CNY: "5.7146" } as const;
const CONDITIONS = ["RESALABLE", "RESALABLE", "RESALABLE", "DAMAGED", "DEFECTIVE"] as const;

async function run(seed: number, first: CostingMethod, allowNegativeStock = false): Promise<void> {
  const random = seeded(seed);
  const chance = (probability: number): boolean => random.next() < probability;
  const ctx = await createOrg({ costingMethod: first, allowNegativeStock });
  const paper = new Paper(first);
  const warehouses = [
    await defaultWarehouse(ctx),
    (await createWarehouse(ctx, { name: "Магазин", address: null })).id,
  ] as const;
  const shelf = (warehouse: string, product: Product): string => `${warehouse}:${product.variantId}`;

  const tally = {
    salesTotal: dec(0),
    refundsTotal: dec(0),
    costOfGoods: dec(0),
    stockLosses: dec(0),
    adjustments: dec(0),
    operatingExpenses: dec(0),
    incoming: dec(0),
    outgoing: dec(0),
    received: dec(0),
  };
  const add = (name: keyof typeof tally, value: Numeric): void => void (tally[name] = tally[name].plus(dec(value)));

  const products: Product[] = [];
  for (const byWeight of [false, false, false, true]) {
    const price = (random.int(500, 90_000) / 100).toFixed(2);
    const cost = dec(random.int(100, 60_000)).div(100);
    const quantity = dec(byWeight ? random.int(500, 40_000) / 1000 : random.int(1, 30));
    const { variantId } = await addProduct(ctx, {
      price,
      cost: cost.toFixed(),
      quantity: quantity.toFixed(),
      unit: byWeight ? "KG" : "PCS",
    });
    const product = { variantId, price, byWeight };
    products.push(product);
    const value = cost.times(quantity).toDecimalPlaces(4);
    paper.put(shelf(warehouses[0], product), [{ quantity, cost: value }]);
    add("received", value);
  }

  const sales: Sale[] = [];
  const orders: Order[] = [];
  const counts: Count[] = [];

  const some = (from: readonly Product[], max: number): Product[] => {
    const left = [...from];
    return Array.from({ length: Math.min(random.int(1, max), left.length) }, () => {
      const [product] = left.splice(random.int(0, left.length - 1), 1);
      return product!;
    });
  };
  const upTo = (product: Product, most: Dec): Dec =>
    product.byWeight
      ? dec(random.int(1, most.times(1000).toNumber())).div(1000)
      : dec(random.int(1, Math.floor(most.toNumber())));
  const inStock = (warehouse: string): Product[] =>
    products.filter((product) => paper.on(shelf(warehouse, product)).quantity.greaterThan(0));

  const forSale = (warehouse: string): Product[] => (allowNegativeStock ? products : inStock(warehouse));

  const discount = (base: Dec): { type: "PERCENT" | "AMOUNT"; value: string } | null => {
    if (chance(0.6)) return null;
    if (chance(0.5)) return { type: "PERCENT", value: (random.int(0, chance(0.1) ? 10_000 : 3_000) / 100).toFixed(2) };
    return { type: "AMOUNT", value: (random.int(0, base.times(100).toNumber()) / 100).toFixed(2) };
  };
  const off = (given: ReturnType<typeof discount>, base: Dec): Dec =>
    !given ? dec(0) : given.type === "AMOUNT" ? dec(given.value) : base.times(given.value).div(100).toDecimalPlaces(2);
  const payments = (total: Dec): { method: "CASH" | "CASHLESS"; amount: string }[] => {
    if (total.isZero()) return [];
    const cents = total.times(100).toNumber();
    if (cents < 2 || chance(0.7)) return [{ method: chance(0.5) ? "CASH" : "CASHLESS", amount: total.toFixed(2) }];
    const cash = dec(random.int(1, cents - 1)).div(100);
    return [
      { method: "CASH", amount: cash.toFixed(2) },
      { method: "CASHLESS", amount: total.minus(cash).toFixed(2) },
    ];
  };

  /** Кошик, який касир міг би набрати, і його сума, порахована тут само. */
  const cart = (warehouse: string) => {
    const lines = some(forSale(warehouse), 3).map((product) => {
      const { quantity: available } = paper.on(shelf(warehouse, product));
      const quantity = upTo(product, allowNegativeStock ? Dec.max(available, 0).plus(4) : available);
      const gross = quantity.times(product.price).toDecimalPlaces(2);
      const given = discount(gross);
      return { product, quantity, discount: given, net: gross.minus(off(given, gross)) };
    });
    const net = sum(lines.map((line) => line.net));
    const given = discount(net);
    return {
      lines,
      discount: given,
      total: net.minus(off(given, net)),
      items: lines.map(({ product, quantity, discount: line }) => ({
        variantId: product.variantId,
        quantity: quantity.toFixed(),
        discount: line,
      })),
    };
  };
  const sold = async (id: string, warehouse: string, { lines, total }: ReturnType<typeof cart>): Promise<void> => {
    const items = await db().saleItem.findMany({ where: { saleId: id } });
    expect(sum(items.map((item) => item.total)).toFixed(2), "рядки чека складаються в його суму").toBe(
      total.toFixed(2),
    );
    const sale: Sale = { id, warehouse, lines: [] };
    for (const { product, quantity } of lines) {
      const taken = together(paper.take(shelf(warehouse, product), quantity));
      const item = items.find((candidate) => candidate.variantId === product.variantId)!;
      const cost = dec(item.costTotal);
      if (!taken.cost.isNaN()) expect(cost.toFixed(4), "собівартість рядка чека").toBe(taken.cost.toFixed(4));
      sale.lines.push({ itemId: item.id, product, sold: quantity, total: dec(item.total), cost, returned: dec(0) });
      add("costOfGoods", cost);
    }
    sales.push(sale);
    add("salesTotal", total);
  };

  const operations = {
    async sale() {
      const warehouse = random.pick(warehouses);
      if (forSale(warehouse).length === 0) return false;
      const basket = cart(warehouse);
      const { id } = await sell(ctx, basket.items, basket.total.toFixed(2), {
        warehouseId: warehouse,
        discount: basket.discount,
        payments: payments(basket.total),
      });
      await sold(id, warehouse, basket);
      add("incoming", basket.total);
      return true;
    },

    async oversell() {
      if (allowNegativeStock) return false;
      const warehouse = random.pick(warehouses);
      const product = random.pick(products);
      const quantity = paper.on(shelf(warehouse, product)).quantity.plus(1);
      const total = quantity.times(product.price).toDecimalPlaces(2).toFixed(2);
      await expect(
        sell(ctx, [{ variantId: product.variantId, quantity: quantity.toFixed() }], total, { warehouseId: warehouse }),
      ).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });
      return true;
    },

    async return() {
      const open = sales.filter((sale) => sale.lines.some((line) => line.returned.lessThan(line.sold)));
      if (open.length === 0) return false;
      const sale = random.pick(open);
      const left = sale.lines.filter((line) => line.returned.lessThan(line.sold));
      const chosen = chance(0.4) ? left : [random.pick(left)];
      const back = chosen.map((line) => {
        const rest = line.sold.minus(line.returned);
        const quantity = chance(0.5) ? rest : upTo(line.product, rest);
        const after = line.returned.plus(quantity);
        const result = {
          line,
          quantity,
          condition: random.pick(CONDITIONS),
          total: between(line.total, line.returned, after, line.sold, 2),
          cost: between(line.cost, line.returned, after, line.sold, 4),
        };
        line.returned = after;
        return result;
      });
      const total = sum(back.map((line) => line.total));
      for (const { line, quantity, condition, cost } of back) {
        if (condition !== "RESALABLE") continue;
        paper.put(shelf(sale.warehouse, line.product), [{ quantity, cost }]);
        add("costOfGoods", cost.negated());
      }
      const basket = chance(0.3) && forSale(sale.warehouse).length > 0 ? cart(sale.warehouse) : null;
      const credited = basket ? Dec.min(total, basket.total) : dec(0);
      const operationKey = key();
      await giveBack(
        ctx,
        sale.id,
        {
          reason: "NOT_SUITABLE",
          items: back.map(({ line, quantity, condition }) => ({
            saleItemId: line.itemId,
            quantity: quantity.toFixed(),
            condition,
          })),
          refunds: payments(total.minus(credited)),
          exchange: basket && {
            items: basket.items,
            discount: basket.discount,
            payments: payments(basket.total.minus(credited)),
            expectedTotal: basket.total.toFixed(2),
          },
        },
        operationKey,
      );
      add("refundsTotal", total);
      add("outgoing", total.minus(credited));
      if (basket) {
        const next = await db().sale.findFirstOrThrow({ where: { exchangeReturnId: operationKey } });
        await sold(next.id, sale.warehouse, basket);
        add("incoming", basket.total.minus(credited));
      }
      return true;
    },

    async writeOff() {
      const warehouse = random.pick(warehouses);
      const chosen = some(inStock(warehouse), 2);
      if (chosen.length === 0) return false;
      const items = chosen.map((product) => ({
        product,
        quantity: upTo(product, paper.on(shelf(warehouse, product)).quantity),
      }));
      await manual({ type: "WRITE_OFF", warehouseId: warehouse, items: lines(items) });
      for (const { product, quantity } of items)
        add("stockLosses", together(paper.take(shelf(warehouse, product), quantity)).cost);
      return true;
    },

    async receipt() {
      const warehouse = random.pick(warehouses);
      const product = random.pick(products);
      const quantity = upTo(product, dec(20));
      const unitCost = dec(random.int(0, 9_999_999)).div(10_000);
      await manual({
        type: "RECEIPT",
        warehouseId: warehouse,
        items: lines([{ product, quantity }]).map((line) => ({ ...line, unitCost: unitCost.toFixed() })),
      });
      const cost = unitCost.times(quantity).toDecimalPlaces(4);
      paper.put(shelf(warehouse, product), [{ quantity, cost }]);
      add("received", cost);
      return true;
    },

    async adjustment() {
      const warehouse = random.pick(warehouses);
      const known = products.filter((product) => !paper.on(shelf(warehouse, product)).quantity.isZero());
      if (known.length === 0) return false;
      const product = random.pick(known);
      const { quantity } = paper.on(shelf(warehouse, product));
      const more = quantity.lessThan(0) || chance(0.5);
      const actual = more ? Dec.max(quantity, 0).plus(upTo(product, dec(5))) : quantity.minus(upTo(product, quantity));
      await manual({
        type: "ADJUSTMENT",
        warehouseId: warehouse,
        items: [{ variantId: product.variantId, actualQuantity: actual.toFixed() }],
      });
      add("adjustments", correct(shelf(warehouse, product), actual.minus(quantity)));
      return true;
    },

    async transfer() {
      const [from, to] = chance(0.6) ? warehouses : ([warehouses[1], warehouses[0]] as const);
      const chosen = some(inStock(from), 2);
      if (chosen.length === 0) return false;
      const items = chosen.map((product) => ({
        product,
        quantity: upTo(product, paper.on(shelf(from, product)).quantity),
      }));
      await manual({ type: "TRANSFER", warehouseId: from, toWarehouseId: to, items: lines(items) });
      for (const { product, quantity } of items)
        paper.put(shelf(to, product), paper.take(shelf(from, product), quantity));
      return true;
    },

    /** Рахують і застосовують у різний час: між ними встигають продати, отримати чи перемістити той самий товар. */
    async inventory() {
      const warehouse = random.pick(warehouses);
      const open = counts.findIndex((count) => count.warehouse === warehouse);
      if (open < 0) {
        const { id } = await startInventory(ctx, { warehouseId: warehouse, categoryId: null, comment: null }, key());
        const items = [];
        for (const product of some(products, 3)) {
          const { quantity } = paper.on(shelf(warehouse, product));
          // Товар, якого в обліку не було, знаходять лише там, де його собівартість уже відома.
          const same = quantity.isZero() || (quantity.greaterThan(0) && chance(0.5));
          const counted = same ? quantity : Dec.max(0, quantity.plus(random.int(-3, 3)));
          await countItem(
            ctx,
            id,
            inventoryCountSchema.parse({ variantId: product.variantId, quantity: counted.toFixed() }),
            key(),
          );
          items.push({ product, difference: counted.minus(quantity) });
        }
        counts.push({ id, warehouse, items });
        return true;
      }
      const [count] = counts.splice(open, 1);
      const lacking = count!.items.some(
        ({ product, difference }) =>
          difference.lessThan(0) && paper.on(shelf(warehouse, product)).quantity.plus(difference).lessThan(0),
      );
      // Надлишок на порожній полиці оцінюється за останньою відомою ціною, а її папір не пам'ятає.
      const unknown = count!.items.some(
        ({ product, difference }) => difference.greaterThan(0) && paper.on(shelf(warehouse, product)).quantity.isZero(),
      );
      if (unknown && !allowNegativeStock) return false;
      const applied = applyInventory(ctx, count!.id, key());
      if (lacking) {
        await expect(applied).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });
        return true;
      }
      await applied;
      for (const { product, difference } of count!.items)
        add("stockLosses", correct(shelf(warehouse, product), difference).negated());
      return true;
    },

    async order() {
      const currency = random.pick(["UAH", "UAH", "USD", "CNY"] as const);
      const chosen = some(products, 3).map((product) => ({
        product,
        ordered: upTo(product, dec(30)),
        unitPrice: dec(random.int(0, 5_000_000)).div(10_000).div(RATES[currency]).toDecimalPlaces(4),
      }));
      const costs = Array.from({ length: random.int(0, 2) }, () => {
        const costCurrency = random.pick(["UAH", "USD"] as const);
        return {
          type: random.pick(["SHIPPING", "PACKAGING", "COMMISSION"] as const),
          amount: (random.int(1, 90_000) / 100).toFixed(2),
          currency: costCurrency,
          exchangeRate: RATES[costCurrency],
        };
      });
      const { id } = await orderPurchase(ctx, {
        currency,
        exchangeRate: RATES[currency],
        allocationMethod: chance(0.5) ? "BY_VALUE" : "BY_QUANTITY",
        items: chosen.map(({ product, ordered, unitPrice }) => ({
          variantId: product.variantId,
          quantity: ordered.toFixed(),
          unitPrice: unitPrice.toFixed(),
        })),
        costs,
      });
      const rows = await db().purchaseItem.findMany({ where: { purchaseId: id } });
      const goods = chosen.map((line) => line.ordered.times(line.unitPrice).toDecimalPlaces(2).times(RATES[currency]));
      const extras = costs.map((cost) => dec(cost.amount).times(cost.exchangeRate).toDecimalPlaces(2));
      expect(
        sum(rows.map((row) => row.landedTotal)).toFixed(4),
        "собівартість рядків разом дорівнює товару з доставкою",
      ).toBe(sum([...goods.map((value) => value.toDecimalPlaces(4)), ...extras]).toFixed(4));
      orders.push({
        id,
        currency,
        rate: RATES[currency],
        open: true,
        paid: dec(0),
        lines: chosen.map(({ product, ordered }) => {
          const row = rows.find((candidate) => candidate.variantId === product.variantId)!;
          return { itemId: row.id, product, ordered, received: dec(0), landed: dec(row.landedTotal) };
        }),
      });
      return true;
    },

    /** Те саме замовлення довозять кількома частинами: кожна забирає рівно свою частку вартості. */
    receive: () => {
      const open = orders.filter((order) => order.open);
      return open.length > 0 && accept(chance(0.7) ? open[0]! : random.pick(open), chance(0.15));
    },

    async pay() {
      const order = orders.find((candidate) => candidate.lines.some((line) => !line.received.isZero()) && chance(0.5));
      if (!order) return false;
      const { total } = await db().purchase.findUniqueOrThrow({ where: { id: order.id } });
      const rest = dec(total).minus(order.paid);
      if (rest.lessThanOrEqualTo(0)) return false;
      const amount = chance(0.5) ? rest : dec(random.int(1, rest.times(100).toNumber())).div(100);
      await payPurchase(ctx, order.id, {
        amount: amount.toFixed(2),
        currency: order.currency,
        exchangeRate: order.rate,
      });
      order.paid = order.paid.plus(amount);
      add("outgoing", amount.times(order.rate).toDecimalPlaces(2));
      return true;
    },

    async expense() {
      const amount = (random.int(1, 500_000) / 100).toFixed(2);
      const paid = chance(0.6);
      const category = (await inTenant(ctx, listExpenseCategories)).find((candidate) => candidate.name === "Реклама")!;
      await createExpense(
        ctx,
        expenseSchema.parse({
          categoryId: category.id,
          amount,
          expenseDate: today(),
          payment: paid ? { method: "CASHLESS", paidAt: today() } : null,
        }),
        key(),
      );
      add("operatingExpenses", amount);
      if (paid) add("outgoing", amount);
      return true;
    },

    async method() {
      if (chance(0.5)) return false;
      const next = paper.method === "FIFO" ? "WEIGHTED_AVERAGE" : "FIFO";
      await switchCostingMethod(ctx, next);
      paper.switchTo(next);
      return true;
    },
  };

  function lines(items: readonly { product: Product; quantity: Dec }[]) {
    return items.map(({ product, quantity }) => ({ variantId: product.variantId, quantity: quantity.toFixed() }));
  }
  function manual(values: object) {
    return stockOperation(ctx, stockOperationSchema.parse({ reason: "Перевірка обліку", ...values }), key());
  }
  /** Різниця, знайдена на полиці: надлишок стає на облік за поточною собівартістю одиниці. Повертає зміну вартості. */
  function correct(place: string, difference: Dec): Dec {
    if (difference.isZero()) return dec(0);
    if (difference.lessThan(0)) return together(paper.take(place, difference.abs())).cost.negated();
    const { quantity, cost } = paper.on(place);
    const added = quantity.greaterThan(0)
      ? cost.div(quantity).toDecimalPlaces(6).times(difference).toDecimalPlaces(4)
      : UNKNOWN;
    paper.put(place, [{ quantity: difference, cost: added }]);
    return added;
  }
  async function accept(order: Order, everything: boolean): Promise<boolean> {
    const warehouse = random.pick(warehouses);
    const waiting = order.lines.filter((line) => line.received.lessThan(line.ordered));
    const parts = (everything ? waiting : waiting.slice(0, random.int(1, waiting.length))).map((line) => {
      const rest = line.ordered.minus(line.received);
      const half = Dec.max(rest.div(2).toDecimalPlaces(3), line.product.byWeight ? "0.001" : 1);
      return { line, quantity: everything ? rest : upTo(line.product, half) };
    });
    await receivePurchase(
      ctx,
      order.id,
      {
        warehouseId: warehouse,
        comment: null,
        items: parts.map(({ line, quantity }) => ({ itemId: line.itemId, quantity: quantity.toFixed() })),
      },
      key(),
    );
    for (const { line, quantity } of parts) {
      const after = line.received.plus(quantity);
      const cost = between(line.landed, line.received, after, line.ordered, 4);
      line.received = after;
      paper.put(shelf(warehouse, line.product), [{ quantity, cost }]);
      add("received", cost);
    }
    order.open = order.lines.some((line) => line.received.lessThan(line.ordered));
    return true;
  }
  async function close(order: Order): Promise<void> {
    const { totalBase } = await db().purchase.findUniqueOrThrow({ where: { id: order.id } });
    await closePurchase(ctx, order.id, key());
    order.open = false;
    const lost = await db().expense.findMany({ where: { purchaseId: order.id } });
    add("operatingExpenses", sum(lost.map((expense) => expense.amountBase)));
    const closed = await db().purchase.findUniqueOrThrow({ where: { id: order.id } });
    expect(dec(closed.totalBase).lessThanOrEqualTo(dec(totalBase)), "недопоставка не збільшує закупівлі").toBe(true);
  }

  const done: string[] = [];
  /** Перші рядки повідомлення про розбіжність показують, що саме до неї привело. */
  const trail = (): string => `${first}, послідовність ${seed}, крок ${done.length}: ${done.slice(-6).join(", ")}`;
  const compare = async (): Promise<void> => {
    const rows = await db().stockBalance.findMany({ where: { tenantId: ctx.tenantId } });
    for (const row of rows) paper.learn(`${row.warehouseId}:${row.variantId}`, dec(row.totalCost));
    const text = ({ quantity, cost }: Lot): string =>
      quantity.toFixed(3) + (quantity.lessThan(0) ? "" : ` на ${cost.toFixed(4)}`);
    const empty = text({ quantity: dec(0), cost: dec(0) });
    const listed = (entries: [string, string][]) =>
      Object.fromEntries(entries.filter(([, value]) => value !== empty).sort(([a], [b]) => (a < b ? -1 : 1)));
    expect(
      listed(
        rows.map((row) => [
          `${row.warehouseId}:${row.variantId}`,
          text({ quantity: dec(row.quantity), cost: dec(row.totalCost) }),
        ]),
      ),
      trail(),
    ).toEqual(listed([...paper.shelves.keys()].map((place) => [place, text(paper.on(place))])));
  };

  const names = Object.keys(operations) as (keyof typeof operations)[];
  const often = ["sale", "sale", "sale", "return", "return", "order", "receive", "receive", "transfer"] as const;
  await compare();
  while (done.length < STEPS) {
    // Розпочату інвентаризацію завершують за кілька операцій, як і насправді.
    const name =
      counts.length > 0 && chance(0.2) ? "inventory" : random.pick([...names, ...often, "inventory"] as const);
    if (!(await operations[name]())) continue;
    done.push(name);
    await compare();
  }

  for (const order of orders) {
    if (!order.open) continue;
    if (order.lines.some((line) => !line.received.isZero()) && chance(0.5)) await close(order);
    else await accept(order, true);
    done.push("завершення закупівлі");
    await compare();
  }

  const { stock, layers, saleTotals, salePayments, returnPayments } = await checkIntegrity(ctx);
  expect({ stock, layers, saleTotals, salePayments, returnPayments }, trail()).toEqual({
    stock: [],
    layers: 0,
    saleTotals: 0,
    salePayments: 0,
    returnPayments: 0,
  });

  const period = resolvePeriod({ period: "30d" }, ctx.settings.timezone);
  const money = (values: Record<string, Numeric>): Record<string, string> =>
    Object.fromEntries(Object.entries(values).map(([name, value]) => [name, dec(value).toFixed(2)]));
  const [report, cash, owed, totals, byProduct, byCategory] = await inTenant(
    ctx,
    async (tx) =>
      [
        await profitReport(tx, ctx, period),
        await cashFlow(tx, ctx, period),
        await obligations(tx, ctx),
        await stockTotals(tx, ctx),
        await productProfit(tx, ctx, period, { sort: "revenue", limit: 100 }),
        await categoryProfit(tx, ctx, period),
      ] as const,
  );

  const revenue = tally.salesTotal.minus(tally.refundsTotal);
  const grossProfit = revenue.minus(tally.costOfGoods);
  const expected = {
    salesTotal: tally.salesTotal,
    refundsTotal: tally.refundsTotal,
    revenue,
    costOfGoods: tally.costOfGoods,
    grossProfit,
    operatingExpenses: tally.operatingExpenses,
    // Уточнену ціну проданого наперед і знайденого на порожній полиці папір не знає, її перевіряє вартість складу нижче.
    ...(!allowNegativeStock && {
      stockLosses: tally.stockLosses,
      adjustments: tally.adjustments,
      netProfit: grossProfit.minus(tally.stockLosses).minus(tally.operatingExpenses),
    }),
  };
  const reported = Object.fromEntries(
    Object.keys(expected).map((name) => [name, report[name as keyof typeof expected & keyof typeof report]!]),
  );
  expect(money(reported), `звіт про прибуток: ${trail()}`).toEqual(money(expected));
  expect(money({ incoming: cash.incoming, outgoing: cash.outgoing, net: cash.net }), "рух грошей").toEqual(
    money({
      incoming: tally.incoming,
      outgoing: tally.outgoing,
      net: tally.incoming.minus(tally.outgoing),
    }),
  );

  // Гроші не з'являються і не зникають: усе, що надійшло на склад, або там лежить, або продане, списане чи виправлене.
  // Суми зі звіту округлено до копійки, тому з ними збіг перевіряється з точністю до цих копійок.
  const { stockLosses, adjustments } = allowNegativeStock ? report : tally;
  const { _sum: value } = await db().stockBalance.aggregate({
    where: { tenantId: ctx.tenantId },
    _sum: { totalCost: true },
  });
  const left = tally.received.minus(tally.costOfGoods).minus(dec(stockLosses)).plus(dec(adjustments));
  expect(left.minus(dec(value.totalCost)).abs().toNumber(), `вартість складу: ${trail()}`).toBeLessThanOrEqual(
    allowNegativeStock ? 0.01 : 0,
  );
  expect(dec(totals.cost).toFixed(2)).toBe(dec(value.totalCost).toFixed(2));

  for (const [name, rows] of [
    ["товарами", byProduct.items],
    ["категоріями", byCategory],
  ] as const) {
    expect(sum(rows.map((row) => row.revenue)).toFixed(2), `виручка за ${name}`).toBe(revenue.toFixed(2));
    // Кожен рядок звіту округлено до копійки окремо.
    expect(
      sum(rows.map((row) => row.cost))
        .minus(tally.costOfGoods)
        .abs()
        .toNumber(),
    ).toBeLessThanOrEqual(0.03);
  }

  const purchases = await db().purchase.findMany({ where: { tenantId: ctx.tenantId } });
  const balance = orders.map((order) => {
    const { total } = purchases.find((purchase) => purchase.id === order.id)!;
    return dec(total).minus(order.paid).times(order.rate).toDecimalPlaces(2);
  });
  expect(money({ debt: owed.debt, overpaid: owed.overpaid }), "розрахунки з постачальниками").toEqual(
    money({
      debt: sum(balance.filter((value) => value.greaterThan(0))),
      overpaid: sum(balance.filter((value) => value.lessThan(0))).abs(),
    }),
  );
}

describe("облік збігається з порахованим на папері", () => {
  it.each(seeds)("середньозважена собівартість, послідовність %i", (seed) => run(seed, "WEIGHTED_AVERAGE"), 120_000);
  it.each(seeds)("FIFO, послідовність %i", (seed) => run(seed, "FIFO"), 120_000);
  it.each(seeds)(
    "продаж без залишку дозволено, послідовність %i",
    (seed) => run(seed, seed % 2 ? "WEIGHTED_AVERAGE" : "FIFO", true),
    120_000,
  );
});
