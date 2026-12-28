import { describe, expect, it } from "vitest";
import { Dec, dec, sum } from "@/lib/decimal";
import {
  type CostLayer,
  type CostingMethod,
  type StockChange,
  type StockState,
  emptyState,
  issue,
  receive,
} from "@/lib/domain/costing";
import { seeded } from "../support/random";

/** Невеликий склад у пам'яті: повторює те, що сервіс робить у базі. */
class Shelf {
  state: StockState = emptyState();
  layers: CostLayer[] = [];
  journal: StockChange[] = [];

  constructor(readonly method: CostingMethod) {}

  in(quantity: number | string, cost: number | string) {
    const result = receive(this.method, this.state, this.layers, { quantity, cost });
    this.state = result.state;
    this.layers = result.layers;
    this.journal.push(...result.changes);
    return result.changes;
  }

  out(quantity: number | string, fallback?: number) {
    const result = issue(this.method, this.state, this.layers, quantity, fallback);
    this.state = result.state;
    this.layers = result.layers;
    this.journal.push(result.change);
    return result.change.totalCost.negated().toNumber();
  }
}

const at = (shelf: Shelf) => [shelf.state.quantity.toNumber(), shelf.state.cost.toNumber()];

describe("середньозважена собівартість", () => {
  it("змішує партії за вартістю", () => {
    const shelf = new Shelf("WEIGHTED_AVERAGE");
    shelf.in(10, 1000);
    shelf.in(10, 1400);
    expect(shelf.out(5)).toBe(600);
    expect(at(shelf)).toEqual([15, 1800]);
  });

  it("не залишає копійок, коли товар закінчився", () => {
    const shelf = new Shelf("WEIGHTED_AVERAGE");
    shelf.in(3, 100);
    expect(shelf.out(1)).toBe(33.3333);
    expect(shelf.out(1)).toBe(33.3334);
    expect(shelf.out(1)).toBe(33.3333);
    expect(at(shelf)).toEqual([0, 0]);
  });

  it("нова закупівля не змінює собівартість уже проданого", () => {
    const shelf = new Shelf("WEIGHTED_AVERAGE");
    shelf.in(10, 1000);
    const sold = shelf.out(4);
    shelf.in(100, 50_000);
    expect(sold).toBe(400);
    expect(shelf.journal[1]!.totalCost.toNumber()).toBe(-400);
  });

  it("повернення за первісною собівартістю відновлює залишок", () => {
    const shelf = new Shelf("WEIGHTED_AVERAGE");
    shelf.in(10, 1000);
    const cost = shelf.out(2);
    shelf.in(10, 2000);
    shelf.in(2, cost);
    expect(at(shelf)).toEqual([20, 3000]);
  });
});

describe("FIFO", () => {
  it("списує найстаріші партії першими", () => {
    const shelf = new Shelf("FIFO");
    shelf.in(10, 1000);
    shelf.in(10, 1400);
    expect(shelf.out(5)).toBe(500);
    expect(shelf.out(10)).toBe(500 + 700);
    expect(at(shelf)).toEqual([5, 700]);
  });

  it("зберігає партії під час переміщення", () => {
    const from = new Shelf("FIFO");
    from.in(2, 20);
    from.in(2, 60);
    const moved = issue("FIFO", from.state, from.layers, 3);
    const to = receive("FIFO", emptyState(), [], { quantity: 3, cost: 50, pieces: moved.pieces });
    expect(to.layers.map((l) => [l.quantity.toNumber(), l.remainingCost.toNumber()])).toEqual([
      [2, 20],
      [1, 30],
    ]);
  });
});

describe("від'ємний залишок", () => {
  it.each(["WEIGHTED_AVERAGE", "FIFO"] as const)("%s: різниця собівартості стає окремою корекцією", (method) => {
    const shelf = new Shelf(method);
    shelf.in(2, 20);
    expect(shelf.out(5)).toBe(50);
    expect(at(shelf)).toEqual([-3, -30]);

    const changes = shelf.in(10, 120);
    expect(changes).toHaveLength(2);
    expect(changes[1]!.quantity.toNumber()).toBe(0);
    expect(changes[1]!.totalCost.toNumber()).toBe(-6);
    expect(at(shelf)).toEqual([7, 84]);
  });

  it("часткове покриття лишає борг за попередньою оцінкою", () => {
    const shelf = new Shelf("WEIGHTED_AVERAGE");
    shelf.out(10, 10);
    shelf.in(4, 48);
    expect(at(shelf)).toEqual([-6, -60]);
  });

  it("без жодної закупівлі використовує запасну ціну", () => {
    const shelf = new Shelf("WEIGHTED_AVERAGE");
    expect(shelf.out(2, 15)).toBe(30);
  });

  it("повне покриття без різниці в ціні не створює корекції", () => {
    const shelf = new Shelf("WEIGHTED_AVERAGE");
    shelf.out(3, 10);
    expect(shelf.in(3, 30)).toHaveLength(1);
    expect(at(shelf)).toEqual([0, 0]);
  });
});

describe("властивості на випадкових операціях", () => {
  it.each(["WEIGHTED_AVERAGE", "FIFO"] as const)("%s: журнал, залишок і партії завжди узгоджені", (method) => {
    for (let seed = 1; seed <= 150; seed++) {
      const random = seeded(seed);
      const shelf = new Shelf(method);
      for (let step = 0; step < 60; step++) {
        if (random.next() < 0.5) shelf.in(random.int(1, 40) / 4, random.int(0, 90_000) / 100);
        else shelf.out(random.int(1, 40) / 4, random.int(0, 500) / 10);

        const last = shelf.journal.at(-1)!;
        expect(sum(shelf.journal.map((c) => c.quantity)).equals(shelf.state.quantity)).toBe(true);
        expect(sum(shelf.journal.map((c) => c.totalCost)).equals(shelf.state.cost)).toBe(true);
        expect(last.after.quantity.equals(shelf.state.quantity)).toBe(true);
        if (shelf.state.quantity.isZero()) expect(shelf.state.cost.toNumber()).toBe(0);
        // Вартість залишку має той самий знак, що й кількість.
        expect(shelf.state.cost.times(shelf.state.quantity).greaterThanOrEqualTo(0)).toBe(true);
        if (method === "FIFO") {
          const positive = shelf.state.quantity.greaterThan(0);
          expect(sum(shelf.layers.map((l) => l.remaining)).equals(positive ? shelf.state.quantity : 0)).toBe(true);
          expect(sum(shelf.layers.map((l) => l.remainingCost)).equals(positive ? shelf.state.cost : 0)).toBe(true);
        }
      }
      for (let i = 1; i < shelf.journal.length; i++) {
        expect(shelf.journal[i]!.before.cost.equals(shelf.journal[i - 1]!.after.cost)).toBe(true);
      }
    }
  });

  it("обидва методи списують однакову загальну вартість, коли товар розпродано", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const random = seeded(seed);
      const wac = new Shelf("WEIGHTED_AVERAGE");
      const fifo = new Shelf("FIFO");
      let stock = new Dec(0);
      let wacCost = dec(0);
      let fifoCost = dec(0);
      for (let i = 0; i < 20; i++) {
        const quantity = random.int(1, 20);
        const cost = random.int(1, 9999) / 100;
        wac.in(quantity, cost);
        fifo.in(quantity, cost);
        stock = stock.plus(quantity);
        const sell = random.int(1, stock.toNumber());
        wacCost = wacCost.plus(wac.out(sell));
        fifoCost = fifoCost.plus(fifo.out(sell));
        stock = stock.minus(sell);
      }
      if (!stock.isZero()) {
        wacCost = wacCost.plus(wac.out(stock.toString()));
        fifoCost = fifoCost.plus(fifo.out(stock.toString()));
      }
      expect(wacCost.toFixed(4)).toBe(fifoCost.toFixed(4));
    }
  });
});

it("відхиляє нульову кількість", () => {
  expect(() => receive("FIFO", emptyState(), [], { quantity: 0, cost: 1 })).toThrow();
  expect(() => issue("FIFO", emptyState(), [], 0)).toThrow();
});
