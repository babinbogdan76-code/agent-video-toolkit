import { describe, expect, it } from "vitest";
import { gtinCheckDigit, isValidGtin, normalizeBarcode } from "@/lib/barcode";
import { newId } from "@/lib/id";
import { CURRENCY_NAMES, currencyTitle } from "@/lib/labels";
import { likePattern, normalizeSearch, searchTokens } from "@/lib/search";

describe("пошук", () => {
  it("не розрізняє регістр, апострофи, ґ/г, є/е, ї/і та розкладку", () => {
    expect(normalizeSearch("Сім'я")).toBe(normalizeSearch("СІМʼЯ"));
    expect(normalizeSearch("Ґудзик")).toBe(normalizeSearch("гудзик"));
    expect(normalizeSearch("Єнот їжак")).toBe(normalizeSearch("енот іжак"));
    expect(normalizeSearch("АВ-12")).toBe(normalizeSearch("ab-12"));
  });

  it("ділить запит на слова без повторів і обмежує їх кількість", () => {
    expect(searchTokens("  Чохол   чохол iPhone ")).toHaveLength(2);
    expect(searchTokens("")).toEqual([]);
    expect(searchTokens("1 2 3 4 5 6 7 8")).toHaveLength(6);
  });

  it("не дає символам LIKE змінити запит", () => {
    expect(likePattern("50%_a\\")).toBe("%50\\%\\_a\\\\%");
  });
});

describe("штрихкоди", () => {
  it("перевіряє контрольну цифру", () => {
    expect(gtinCheckDigit("400638133393")).toBe(1);
    expect(isValidGtin("4006381333931")).toBe(true);
    expect(isValidGtin("4006381333932")).toBe(false);
    expect(isValidGtin("96385074")).toBe(true);
    expect(isValidGtin("abc")).toBe(false);
  });

  it("зводить UPC-A до EAN-13, а внутрішні коди не чіпає", () => {
    expect(normalizeBarcode("036000291452")).toBe("0036000291452");
    expect(normalizeBarcode(" 4006381333931 ")).toBe("4006381333931");
    expect(normalizeBarcode("SHOP-0001")).toBe("SHOP-0001");
  });
});

it("ідентифікатори UUID v7 унікальні та впорядковані за часом", () => {
  const ids = Array.from({ length: 200 }, (_, i) => newId(1_800_000_000_000 + i));
  expect(new Set(ids).size).toBe(200);
  expect([...ids].sort()).toEqual(ids);
  expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

it("назва валюти посеред рядка пишеться з малої літери, а США лишається великими", () => {
  const codes = Object.keys(CURRENCY_NAMES) as (keyof typeof CURRENCY_NAMES)[];
  expect(codes.map(currencyTitle)).toEqual(["UAH, гривня", "USD, долар США", "EUR, євро", "CNY, юань"]);
});
