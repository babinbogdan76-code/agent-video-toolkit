import { describe, expect, it } from "vitest";
import { chartPoints } from "@/components/charts/chart-points";
import { axisWidth, niceTicks } from "@/components/charts/ticks";
import { buckets, resolvePeriod } from "@/lib/period";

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
    expect(axisWidth(["0", "20"])).toBe(26);
    expect(axisWidth(["0", "3\u00a0000"])).toBe(45.5);
    // Виміряно в Chrome: 51 px сам підпис і 8 px до сітки.
    expect(axisWidth(["0", "800\u00a0млн"])).toBeGreaterThan(59);
    expect(axisWidth(["-150\u00a0тис.", "0"])).toBeGreaterThan(axisWidth(["150\u00a0тис.", "0"]));
    expect(axisWidth([])).toBe(10);
  });
});

describe("ряд графіка", () => {
  const timezone = "Europe/Kyiv";
  const now = new Date("2026-12-28T12:20:00Z"); // понеділок, 14:20 за Києвом
  const series = (query: Parameters<typeof resolvePeriod>[0]) => {
    const period = resolvePeriod(query, timezone, now);
    const rows = buckets(period, timezone).map((bucket) => ({
      bucket,
      revenue: "100",
      grossProfit: "40",
      netProfit: "30",
      sales: 2,
    }));
    return chartPoints(rows, period, timezone, now);
  };
  const running = (query: Parameters<typeof resolvePeriod>[0]) =>
    series(query)
      .filter((point) => point.running)
      .map((point) => [point.bucket, point.running]);

  it("позначає день, годину і місяць, які ще тривають, і лише їх", () => {
    expect(running({ period: "30d" })).toEqual([["2026-12-28", "день ще триває"]]);
    expect(running({ period: "month" })).toEqual([["2026-12-28", "день ще триває"]]);
    expect(running({ period: "today" })).toEqual([["2026-12-28T14", "година ще триває"]]);
    expect(running({ period: "custom", from: "2026-01-01", to: "2026-12-31" })).toEqual([
      ["2026-12", "місяць ще триває"],
    ]);
  });

  it("не позначає нічого у завершеному періоді, навіть коли він обриває поточний місяць", () => {
    expect(running({ period: "yesterday" })).toEqual([]);
    expect(running({ period: "lastMonth" })).toEqual([]);
    expect(running({ period: "custom", from: "2026-01-01", to: "2026-12-20" })).toEqual([]);
  });

  it("майбутнє лишає порожнім, а не нульовим", () => {
    const points = series({ period: "month" });
    expect(points).toHaveLength(31);
    expect(points.filter((point) => point.values.revenue === null).map((point) => point.bucket)).toEqual([
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ]);
  });
});
