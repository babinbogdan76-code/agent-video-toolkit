import { describe, expect, it, vi } from "vitest";
import {
  formatCompact,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatPercent,
  formatQuantity,
  formatRange,
  formatRelative,
  plural,
} from "@/lib/format";
import { buckets, resolvePeriod } from "@/lib/period";

const KYIV = "Europe/Kyiv";
const view = (value: string) => value.replaceAll("\u00a0", " ");

describe("періоди", () => {
  const now = new Date("2026-03-15T13:30:00Z"); // 15:30 у Києві

  it("сьогодні порівнюється з учора до тієї самої години", () => {
    const period = resolvePeriod({ period: "today" }, KYIV, now);
    expect(period.start.toISOString()).toBe("2026-03-14T22:00:00.000Z");
    expect(period.end.toISOString()).toBe("2026-03-15T22:00:00.000Z");
    expect(period.previous.start.toISOString()).toBe("2026-03-13T22:00:00.000Z");
    expect(period.previous.end.toISOString()).toBe("2026-03-14T13:30:00.000Z");
    expect(period.granularity).toBe("hour");
    expect(buckets(period, KYIV)).toHaveLength(24);
  });

  it("сім днів включають сьогодні", () => {
    const period = resolvePeriod({ period: "7d" }, KYIV, now);
    expect([period.from, period.to]).toEqual(["2026-03-09", "2026-03-15"]);
    expect(period.previous.from).toBe("2026-03-02");
    expect(buckets(period, KYIV)).toHaveLength(7);
  });

  it("минулий місяць порівнюється з повним місяцем перед ним", () => {
    const period = resolvePeriod({ period: "lastMonth" }, KYIV, now);
    expect([period.from, period.to]).toEqual(["2026-02-01", "2026-02-28"]);
    expect([period.previous.from, period.previous.to]).toEqual(["2026-01-01", "2026-01-31"]);
  });

  it("цей місяць порівнюється з такою самою частиною попереднього", () => {
    const period = resolvePeriod({ period: "month" }, KYIV, now);
    expect(period.from).toBe("2026-03-01");
    expect([period.previous.from, period.previous.to]).toEqual(["2026-02-01", "2026-02-15"]);
  });

  it("частина попереднього місяця не заходить у поточний", () => {
    const period = resolvePeriod({ period: "month" }, KYIV, new Date("2026-03-31T12:00:00Z"));
    expect(period.previous.end.getTime()).toBeLessThanOrEqual(period.start.getTime());
    expect(period.previous.to).toBe("2026-02-28");
  });

  it("день переходу на літній час має 23 години", () => {
    const period = resolvePeriod(
      { period: "custom", from: "2026-03-29", to: "2026-03-29" },
      KYIV,
      new Date("2026-04-10T00:00:00Z"),
    );
    expect(period.end.getTime() - period.start.getTime()).toBe(23 * 3_600_000);
    expect([period.previous.from, period.previous.to]).toEqual(["2026-03-28", "2026-03-28"]);
  });

  it("довільний період приймає дати в будь-якому порядку та відкидає неправильні", () => {
    expect(resolvePeriod({ period: "custom", from: "2026-02-10", to: "2026-02-01" }, KYIV, now).from).toBe(
      "2026-02-01",
    );
    expect(resolvePeriod({ period: "custom", from: "2026-02-31", to: "2026-03-01" }, KYIV, now).key).toBe("30d");
    expect(resolvePeriod({ period: "щось" }, KYIV, now).key).toBe("30d");
    const year = resolvePeriod({ period: "custom", from: "2025-01-15", to: "2025-12-31" }, KYIV, now);
    expect(year.granularity).toBe("month");
    expect(buckets(year, KYIV)).toHaveLength(12);
  });
});

describe("форматування", () => {
  it("числа, гроші та кількість", () => {
    expect(view(formatMoney("1234567.5"))).toBe("1 234 567,50 ₴");
    expect(view(formatMoney("1200"))).toBe("1 200 ₴");
    expect(view(formatMoney("-3.1", "USD"))).toBe("−3,10 $");
    expect(view(formatMoney(null))).toBe("–");
    expect(view(formatQuantity("2.500", "KG"))).toBe("2,5 кг");
    expect(view(formatPercent("12.34", { sign: true }))).toBe("+12,3 %");
    expect(formatNumber("-0.001")).toBe("0");
    expect(view(formatCompact(12_500))).toBe("13 тис.");
    expect(view(formatCompact(1_250_000))).toBe("1,3 млн");
  });

  it("дати в часовому поясі організації", () => {
    expect(view(formatDateTime("2026-03-05T22:30:00.000Z", KYIV))).toBe("6 березня 2026, 00:30");
    expect(view(formatDate("2026-03-05"))).toBe("5 березня 2026");
    expect(view(formatRelative("2026-03-14T22:30:00Z", KYIV, new Date("2026-03-15T10:00:00Z")))).toBe(
      "Сьогодні, 00:30",
    );
    expect(view(formatRelative("2026-03-14T10:30:00Z", KYIV, new Date("2026-03-15T10:00:00Z")))).toBe("Вчора, 12:30");
  });

  it("київський час той самий на телефоні, який знає пояс лише під колишньою назвою", async () => {
    const { DateTimeFormat } = Intl;
    const older = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locale, options) {
      if (options?.timeZone === "Europe/Kyiv") throw new RangeError("invalid time zone: Europe/Kyiv");
      return new DateTimeFormat(locale, options);
    });
    vi.resetModules();
    try {
      const format = await import("@/lib/format");
      expect(format.formatDateTime("2026-12-31T22:30:00Z", "Europe/Kyiv")).toBe("1\u00a0січня\u00a02027, 00:30");
      expect(() => format.localDate("2026-12-31T22:30:00Z", "Europe/Nowhere")).toThrow(RangeError);
    } finally {
      older.mockRestore();
    }
  });

  it("проміжок між днями", () => {
    const spring = new Date("2026-03-15T10:00:00Z");
    const range = (from: string, to: string, now = spring) => formatRange(from, to, KYIV, now);
    expect(view(range("2026-03-05", "2026-03-05"))).toBe("5 березня");
    expect(view(range("2026-03-01", "2026-03-15"))).toBe("1–15 березня");
    // Перенесений рядок не починається з тире: перед ним нерозривний пробіл, а після нього звичайний.
    expect(range("2026-02-28", "2026-03-03")).toBe("28\u00a0лютого\u00a0– 3\u00a0березня");
    expect(view(range("2025-12-28", "2026-01-03"))).toBe("28 грудня 2025 – 3 січня 2026");
    // У Києві вже настав 2027 рік, хоча за годинником сервера ще 2026-й.
    const newYear = new Date("2026-12-31T22:30:00Z");
    expect(view(range("2026-12-01", "2026-12-15", newYear))).toBe("1–15 грудня 2026");
    expect(view(range("2027-01-01", "2027-01-15", newYear))).toBe("1–15 січня");
  });

  it("відмінки після числа", () => {
    const forms = ["товар", "товари", "товарів"] as const;
    expect([1, 2, 5, 11, 12, 21, 22, 25, 111, 0].map((n) => plural(n, forms))).toEqual([
      "товар",
      "товари",
      "товарів",
      "товарів",
      "товарів",
      "товар",
      "товари",
      "товарів",
      "товарів",
      "товарів",
    ]);
  });
});
