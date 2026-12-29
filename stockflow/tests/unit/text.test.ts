import { describe, expect, it } from "vitest";
import { figureWidth } from "@/components/figure";
import { gtinCheckDigit, isValidGtin, normalizeBarcode } from "@/lib/barcode";
import { newId } from "@/lib/id";
import { CURRENCY_NAMES, currencyTitle } from "@/lib/labels";
import { phoneEntries } from "@/lib/phone";
import { likePattern, normalizeSearch, searchTokens } from "@/lib/search";
import { wrapLong } from "@/lib/utils";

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

describe("телефони постачальника", () => {
  it("кожен номер набирається окремо, без внутрішнього номера й імені", () => {
    expect(phoneEntries("+380 67 123 45 67, +380 50 765 43 21")).toEqual([
      { text: "+380 67 123 45 67", dial: "+380671234567" },
      { text: "+380 50 765 43 21", dial: "+380507654321" },
    ]);
    expect(phoneEntries("(044) 123-45-67 дод. 12; Олексій 067 1234567")).toEqual([
      { text: "(044) 123-45-67 дод. 12", dial: "0441234567" },
      { text: "Олексій 067 1234567", dial: "0671234567" },
    ]);
    expect(phoneEntries("044 123-45-67 / 067 123 45 67").map(({ dial }) => dial)).toEqual(["0441234567", "0671234567"]);
  });

  it("риска всередині номера, коротка чи незрозуміла частина нового номера не дають", () => {
    expect(phoneEntries("044 123-45-67/68")).toEqual([{ text: "044 123-45-67/68", dial: "0441234567" }]);
    expect(phoneEntries("+380 67 123 45 67, дод. 12").map(({ dial }) => dial)).toEqual(["+380671234567", null]);
    expect(phoneEntries("пишіть у Telegram")).toEqual([{ text: "пишіть у Telegram", dial: null }]);
    expect(phoneEntries("0671234567 0507654321")[0]!.dial).toBeNull();
    expect(phoneEntries("0671234567, 0671234567"), "записаний двічі показано раз").toHaveLength(1);
  });
});

describe("перенесення довгих назв", () => {
  it("будь-де переноситься лише назва без пробілів, звичайні слова лишаються цілими", () => {
    expect(wrapLong("Кабель_USB-C_Lightning_2м_чорний_обплетений")).toBe("wrap-anywhere");
    expect(wrapLong("Електроводонагрівач накопичувальний, сушарка-обігрівач")).toBe("");
  });
});

describe("розмір великих чисел", () => {
  const ems = (...texts: string[]) => Number((figureWidth(...texts) as Record<string, string>)["--ems"]);

  it("не менший за виміряну ширину числа", () => {
    // Найширше з трьох рушіїв і двох накреслень, у кеглях.
    expect(ems("592\u00a0592\u00a0737,20\u00a0₴")).toBeGreaterThanOrEqual(9.3);
    expect(ems("1\u00a0234\u00a0567\u00a0₴")).toBeGreaterThanOrEqual(6.26);
  });

  it("числа одного ряду беруть розмір найдовшого", () => {
    expect(ems("0\u00a0₴", "12\u00a0345,67\u00a0₴", "5\u00a0₴")).toBe(ems("12\u00a0345,67\u00a0₴"));
    expect(ems()).toBe(1);
  });
});
