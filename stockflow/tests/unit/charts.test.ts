import { describe, expect, it } from "vitest";
import { axisWidth, niceTicks } from "@/components/charts/ticks";

describe("вісь графіка", () => {
  it("має круглі поділки від нуля, між якими вміщаються всі значення", () => {
    expect(niceTicks(0, 100)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(0, 7_300_000)).toEqual([0, 2_000_000, 4_000_000, 6_000_000, 8_000_000]);
    expect(niceTicks(-120, 450)).toEqual([-200, 0, 200, 400, 600]);
    for (const [min, max] of [
      [0, 0.3],
      [-3, 12],
      [-94_186_623.81, 1],
      [0, 999.99],
    ] as const) {
      const ticks = niceTicks(min, max);
      expect(ticks[0]).toBeLessThanOrEqual(min);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      expect(ticks).toContain(0);
      expect(ticks.length).toBeLessThanOrEqual(7);
    }
  });

  it("для кількості не має дробових поділок, а порожній графік лишається з віссю", () => {
    expect(niceTicks(0, 1, { integer: true })).toEqual([0, 1]);
    expect(niceTicks(0, 9, { integer: true })).toEqual([0, 5, 10]);
    expect(niceTicks(0, 0, { integer: true })).toEqual([0, 1]);
  });

  it("лишає підписам стільки місця, скільки займає найдовший", () => {
    expect(axisWidth(["0", "20"])).toBe(24);
    expect(axisWidth(["0", "3\u00a0000"])).toBe(41.5);
    expect(axisWidth(["-150\u00a0тис.", "0"])).toBeGreaterThan(axisWidth(["150\u00a0тис.", "0"]));
    expect(axisWidth([])).toBe(10);
  });
});
