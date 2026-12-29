import { expect, it } from "vitest";
import { dec } from "@/lib/decimal";
import { inventoryCountSchema, stockOperationSchema } from "@/lib/schemas/stock";
import { db } from "@/server/db/client";
import { type AppError, toAppError } from "@/server/errors";
import { applyInventory, countItem, startInventory } from "@/server/services/inventory";
import { checkIntegrity, createWarehouse, switchCostingMethod } from "@/server/services/settings";
import { stockOperation } from "@/server/services/stock";
import { seeded } from "../support/random";
import {
  addProduct,
  createOrg,
  defaultWarehouse,
  giveBack,
  key,
  orderPurchase,
  payPurchase,
  receive,
  sell,
} from "./support/factory";

const PEOPLE = Number(process.env.RUSH_PEOPLE ?? 8);
const STEPS = Number(process.env.RUSH_STEPS ?? 20);

/** Відмови, які людина зрозуміє і виправить. Решта означала б, що операції заважають одна одній. */
const EXPLAINED = ["INSUFFICIENT_STOCK", "CONFLICT", "VALIDATION"];

it("година пік: восьмеро людей одночасно продають, повертають, приймають і рахують той самий товар", async () => {
  const ctx = await createOrg({ costingMethod: "FIFO" });
  const warehouses = [
    await defaultWarehouse(ctx),
    (await createWarehouse(ctx, { name: "Магазин", address: null })).id,
  ] as const;
  const products = await Promise.all(
    Array.from({ length: 5 }, () => addProduct(ctx, { price: "10", cost: "6", quantity: "30" })),
  );
  const sales: string[] = [];
  const refused: AppError[] = [];

  const person = async (number: number): Promise<void> => {
    const random = seeded(number);
    /** Товари в довільному порядку: двоє беруть ті самі полиці з різних боків. */
    const pick = (most: number): { variantId: string; quantity: string }[] =>
      products
        .map(({ variantId }) => ({ variantId, order: random.next() }))
        .sort((a, b) => a.order - b.order)
        .slice(0, random.int(1, 4))
        .map(({ variantId }) => ({ variantId, quantity: String(random.int(1, most)) }));
    const total = (items: { quantity: string }[]): string =>
      String(10 * items.reduce((all, item) => all + Number(item.quantity), 0));
    const operate = (values: object) =>
      stockOperation(ctx, stockOperationSchema.parse({ reason: "Година пік", ...values }), key());

    const work = [
      async (warehouseId: string) => {
        const items = pick(3);
        sales.push((await sell(ctx, items, total(items), { warehouseId })).id);
      },
      async () => {
        if (sales.length === 0) return;
        const saleId = random.pick(sales);
        const lines = await db().saleItem.findMany({ where: { saleId } });
        const items = lines.map((line) => ({ saleItemId: line.id, quantity: "1", condition: "RESALABLE" as const }));
        const back = lines.length * 10;
        // Кожне третє повернення є обміном: та сама транзакція і приймає товар, і продає інший.
        const next = random.next() < 0.33 ? pick(2) : null;
        const price = next ? Number(total(next)) : 0;
        const pay = (amount: number) => (amount > 0 ? [{ method: "CASH" as const, amount: String(amount) }] : []);
        await giveBack(ctx, saleId, {
          reason: "NOT_SUITABLE",
          items,
          refunds: pay(back - price),
          exchange: next && { items: next, payments: pay(price - back), expectedTotal: String(price) },
        });
      },
      (warehouseId: string) =>
        operate({
          type: "TRANSFER",
          warehouseId,
          toWarehouseId: warehouses[warehouseId === warehouses[0] ? 1 : 0],
          items: pick(4),
        }),
      (warehouseId: string) =>
        operate({
          type: "ADJUSTMENT",
          warehouseId,
          items: pick(20).map(({ variantId, quantity }) => ({ variantId, actualQuantity: quantity })),
        }),
      async () => {
        const purchase = await orderPurchase(ctx, {
          items: pick(20).map((item) => ({ ...item, unitPrice: "6.5" })),
          costs: [{ type: "SHIPPING", amount: "15", currency: "UAH", exchangeRate: "1" }],
        });
        await Promise.all([receive(ctx, purchase.id), payPurchase(ctx, purchase.id, { amount: "5" })]);
      },
      async (warehouseId: string) => {
        const { id } = await startInventory(ctx, { warehouseId, categoryId: null, comment: null }, key());
        await Promise.all(
          pick(25).map(({ variantId, quantity }) =>
            countItem(ctx, id, inventoryCountSchema.parse({ variantId, quantity }), key()),
          ),
        );
        await applyInventory(ctx, id, key());
      },
    ];
    for (let step = 0; step < STEPS; step++) {
      // Посеред дня власник ще й змінює метод собівартості: операції дочекаються зміни і порахуються за новим.
      if (number === 1 && step === STEPS / 2) await switchCostingMethod(ctx, "WEIGHTED_AVERAGE");
      await random
        .pick([work[0]!, work[0]!, ...work])(random.pick(warehouses))
        .catch((error: unknown) => void refused.push(toAppError(error)));
    }
  };
  await Promise.all(Array.from({ length: PEOPLE }, (_, index) => person(index + 1)));

  expect(
    refused.filter(({ code }) => !EXPLAINED.includes(code)).map(({ code, message }) => `${code}: ${message}`),
  ).toEqual([]);
  expect(refused.length, "більшість операцій вдалася").toBeLessThan((PEOPLE * STEPS) / 2);

  const { stock, layers, saleTotals, salePayments, returnPayments } = await checkIntegrity(ctx);
  expect({ stock, layers, saleTotals, salePayments, returnPayments }).toEqual({
    stock: [],
    layers: 0,
    saleTotals: 0,
    salePayments: 0,
    returnPayments: 0,
  });
  const balances = await db().stockBalance.findMany({ where: { tenantId: ctx.tenantId } });
  expect(balances.filter(({ quantity }) => dec(quantity).lessThan(0))).toEqual([]);

  // Номери чеків ідуть поспіль: відхилена операція номера не займає.
  const numbers = await db().sale.findMany({ where: { tenantId: ctx.tenantId }, select: { number: true } });
  expect(numbers.map(({ number }) => Number(number.replace("Ч-", ""))).sort((a, b) => a - b)).toEqual(
    numbers.map((_, index) => index + 1),
  );
}, 120_000);
