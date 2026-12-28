import { describe, expect, it } from "vitest";
import { dec, sum } from "@/lib/decimal";
import { allocate } from "@/lib/domain/allocate";
import { convert, rateOf } from "@/lib/domain/currency";
import { change, margin, markup, profit, profitability } from "@/lib/domain/finance";
import { calculateImport } from "@/lib/domain/import-calculator";
import { calculateCart } from "@/lib/domain/pricing";
import { calculatePurchase, receiptCost } from "@/lib/domain/purchase";
import { returnAmounts, settleExchange } from "@/lib/domain/returns";
import { seeded } from "../support/random";

const n = (values: { toNumber(): number }[]) => values.map((v) => v.toNumber());

describe("розподіл суми", () => {
  it("не губить копійок", () => {
    expect(n(allocate(100, [1, 1, 1]))).toEqual([33.34, 33.33, 33.33]);
    expect(n(allocate("0.01", [5, 5]))).toEqual([0.01, 0]);
    expect(n(allocate(10, [0, 0]))).toEqual([5, 5]);
    expect(allocate(5, [])).toEqual([]);
  });

  it("частини завжди дають ціле і не перевищують вагу, якщо сума не більша за суму ваг", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const random = seeded(seed);
      const weights = Array.from({ length: random.int(1, 12) }, () => random.int(0, 50_000) / 100);
      const total = dec(sum(weights)).times(random.next()).toDecimalPlaces(2);
      const parts = allocate(total, weights);
      expect(sum(parts).equals(total)).toBe(true);
      parts.forEach((part, i) => {
        expect(part.isNegative() && !part.isZero()).toBe(false);
        expect(part.lessThanOrEqualTo(weights[i]!) || sum(weights).isZero()).toBe(true);
      });
    }
  });
});

describe("сума чека", () => {
  it("враховує знижку на товар і на чек", () => {
    const cart = calculateCart(
      [
        { quantity: 2, unitPrice: "150.50", discount: { type: "PERCENT", value: 10 } },
        { quantity: 1, unitPrice: 99 },
      ],
      { type: "AMOUNT", value: 20 },
    );
    expect(cart.subtotal.toNumber()).toBe(400);
    expect(cart.itemDiscount.toNumber()).toBe(30.1);
    expect(cart.cartDiscount.toNumber()).toBe(20);
    expect(cart.total.toNumber()).toBe(349.9);
    expect(sum(cart.lines.map((l) => l.total)).toNumber()).toBe(349.9);
  });

  it("допускає повну знижку і не допускає більшої", () => {
    expect(calculateCart([{ quantity: 1, unitPrice: 10 }], { type: "PERCENT", value: 100 }).total.toNumber()).toBe(0);
    expect(() => calculateCart([{ quantity: 1, unitPrice: 10 }], { type: "AMOUNT", value: 11 })).toThrow(/більша/);
    expect(() => calculateCart([{ quantity: 1, unitPrice: 10, discount: { type: "PERCENT", value: 101 } }])).toThrow(
      /100/,
    );
    expect(() => calculateCart([{ quantity: 1, unitPrice: 10, discount: { type: "AMOUNT", value: -1 } }])).toThrow();
  });

  it("рахує ваговий товар без похибки з рухомою комою", () => {
    expect(
      calculateCart([
        { quantity: "0.1", unitPrice: "0.2" },
        { quantity: "0.2", unitPrice: "0.35" },
      ]).total.toNumber(),
    ).toBe(0.09);
  });
});

describe("повернення", () => {
  it("часткові повернення разом дають повну суму і собівартість", () => {
    const line = { quantity: 3, total: 100, costTotal: "70.0001", returnedQuantity: 0 };
    const parts = [0, 1, 2].map((returnedQuantity) => returnAmounts({ ...line, returnedQuantity }, 1));
    expect(n(parts.map((p) => p.total))).toEqual([33.33, 33.34, 33.33]);
    expect(sum(parts.map((p) => p.total)).toNumber()).toBe(100);
    expect(sum(parts.map((p) => p.cost)).toNumber()).toBe(70.0001);
  });

  it("не дозволяє повернути більше, ніж продано", () => {
    expect(() => returnAmounts({ quantity: 2, total: 10, costTotal: 5, returnedQuantity: 1 }, 2)).toThrow(/більше/);
    expect(() => returnAmounts({ quantity: 2, total: 10, costTotal: 5, returnedQuantity: 0 }, 0)).toThrow();
  });

  it("будь-який поділ на частини сходиться", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = seeded(seed);
      const quantity = random.int(1, 15);
      const line = { quantity, total: random.int(0, 99_999) / 100, costTotal: random.int(0, 9_999_999) / 10_000 };
      let returned = 0;
      const parts = [];
      while (returned < quantity) {
        const next = random.int(1, quantity - returned);
        parts.push(returnAmounts({ ...line, returnedQuantity: returned }, next));
        returned += next;
      }
      expect(sum(parts.map((p) => p.total)).equals(line.total)).toBe(true);
      expect(sum(parts.map((p) => p.cost)).equals(line.costTotal)).toBe(true);
    }
  });

  it("обмін на дорожчий, дешевший і рівний товар", () => {
    const view = (a: number, b: number) => Object.values(settleExchange(a, b)).map((v) => v.toNumber());
    expect(view(100, 150)).toEqual([100, 50, 0]);
    expect(view(100, 60)).toEqual([60, 0, 40]);
    expect(view(100, 100)).toEqual([100, 0, 0]);
  });
});

describe("собівартість закупівлі", () => {
  const lines = [
    { quantity: 10, unitPrice: 5, weightKg: 1 },
    { quantity: 5, unitPrice: 30, weightKg: "0.4" },
  ];
  const costs = [{ amount: 30, exchangeRate: 40 }];

  it("розподіляє доставку за вартістю, кількістю та вагою", () => {
    const by = (allocation: "BY_VALUE" | "BY_QUANTITY" | "BY_WEIGHT") =>
      n(calculatePurchase(lines, costs, { exchangeRate: 40, allocation }).lines.map((l) => l.allocatedCost));
    expect(by("BY_VALUE")).toEqual([300, 900]);
    expect(by("BY_QUANTITY")).toEqual([800, 400]);
    expect(by("BY_WEIGHT")).toEqual([1000, 200]);
  });

  it("повна вартість дорівнює сумі собівартостей рядків", () => {
    const result = calculatePurchase(lines, costs, { exchangeRate: "41.37", allocation: "BY_VALUE" });
    expect(result.subtotal.toNumber()).toBe(200);
    expect(result.extraBase.toNumber()).toBe(1200);
    expect(result.totalBase.toNumber()).toBe(9474);
    expect(sum(result.lines.map((l) => l.landedTotal)).toNumber()).toBe(9474);
    expect(result.lines[0]!.landedUnitCost.toNumber()).toBe(236.85);
  });

  it("вимагає вагу для розподілу за вагою", () => {
    expect(() =>
      calculatePurchase([{ quantity: 1, unitPrice: 1 }], costs, { exchangeRate: 1, allocation: "BY_WEIGHT" }),
    ).toThrow(/вагу/);
    expect(() => calculatePurchase(lines, costs, { exchangeRate: 0, allocation: "BY_VALUE" })).toThrow(/Курс/);
  });

  it("часткові отримання разом дають собівартість рядка", () => {
    const line = { quantity: 3, landedTotal: 100, receivedQuantity: 0 };
    const parts = [0, 1, 2].map((receivedQuantity) => receiptCost({ ...line, receivedQuantity }, 1));
    expect(sum(parts).toNumber()).toBe(100);
    expect(() => receiptCost({ ...line, receivedQuantity: 2 }, 2)).toThrow(/більше/);
  });
});

describe("валюти", () => {
  const rates = { UAH: 1, USD: "41.5", CNY: "5.8" };

  it("перераховує через базову валюту", () => {
    expect(convert(100, "USD", "UAH", rates).toNumber()).toBe(4150);
    expect(convert(4150, "UAH", "USD", rates).toNumber()).toBe(100);
    expect(convert(100, "CNY", "USD", rates).toDecimalPlaces(4).toNumber()).toBe(13.9759);
    expect(convert(7, "EUR", "EUR", rates).toNumber()).toBe(7);
  });

  it("без курсу не вигадує число", () => {
    expect(() => rateOf(rates, "EUR")).toThrow(/EUR/);
  });
});

describe("калькулятор імпорту", () => {
  const input = {
    unitPrice: 50,
    priceCurrency: "CNY" as const,
    quantity: 100,
    unitWeight: "0.35",
    deliveryPerKg: 6,
    deliveryCurrency: "USD" as const,
    packagingPerUnit: 4,
    packagingCurrency: "UAH" as const,
    commissionPercent: 5,
    commissionFixed: 10,
    commissionCurrency: "USD" as const,
    rates: { UAH: 1, USD: 42, CNY: "5.8" },
    salePrice: 700,
  };

  it("рахує повну собівартість одиниці", () => {
    const result = calculateImport(input);
    expect(result.totalWeight.toNumber()).toBe(35);
    expect(result.goods.toNumber()).toBe(29_000);
    expect(result.delivery.toNumber()).toBe(8_820);
    expect(result.packaging.toNumber()).toBe(400);
    expect(result.commission.toNumber()).toBe(1_450 + 420);
    expect(result.total.toNumber()).toBe(40_090);
    expect(result.unitCost.toNumber()).toBe(400.9);
    expect(result.unitCostUsd!.toNumber()).toBe(9.55);
    expect(result.cnyToUsd!.toNumber()).toBe(0.1381);
    expect(result.profitPerUnit!.toNumber()).toBe(299.1);
    expect(result.markup!.toNumber()).toBe(74.61);
    expect(result.margin!.toNumber()).toBe(42.73);
  });

  it("просить курс лише для валют, які використано", () => {
    expect(
      calculateImport({ ...input, deliveryCurrency: "UAH", commissionFixed: 0, rates: { UAH: 1, CNY: 6 } }).totalUsd,
    ).toBeNull();
    expect(() => calculateImport({ ...input, rates: { UAH: 1, USD: 42 } })).toThrow(/CNY/);
    expect(() => calculateImport({ ...input, quantity: 0 })).toThrow();
  });
});

describe("фінансові показники", () => {
  it("націнка і маржинальність", () => {
    expect(markup(150, 100)!.toNumber()).toBe(50);
    expect(margin(150, 100)!.toNumber()).toBe(33.33);
    expect(markup(150, 0)).toBeNull();
    expect(margin(0, 10)).toBeNull();
    expect(margin(80, 100)!.toNumber()).toBe(-25);
  });

  it("прибуток враховує повернення, витрати та втрати складу", () => {
    const result = profit({
      salesTotal: 10_000,
      refundsTotal: 1_000,
      salesCost: 6_000,
      returnedCost: 500,
      operatingExpenses: 1_200,
      stockLosses: 300,
    });
    expect(result.revenue.toNumber()).toBe(9_000);
    expect(result.costOfGoods.toNumber()).toBe(5_500);
    expect(result.grossProfit.toNumber()).toBe(3_500);
    expect(result.expenses.toNumber()).toBe(1_500);
    expect(result.netProfit.toNumber()).toBe(2_000);
    expect(profitability(result.netProfit, result.revenue)!.toNumber()).toBe(22.22);
  });

  it("зміна до попереднього періоду", () => {
    expect(change(150, 100)!.toNumber()).toBe(50);
    expect(change(50, -100)!.toNumber()).toBe(150);
    expect(change(10, 0)).toBeNull();
  });
});
