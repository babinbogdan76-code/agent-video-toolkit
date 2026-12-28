export const UNITS = ["PCS", "PAIR", "SET", "PACK", "KG", "G", "L", "ML", "M", "M2"] as const;
export type Unit = (typeof UNITS)[number];

export const UNIT_INFO: Record<Unit, { short: string; name: string; fractional: boolean }> = {
  PCS: { short: "шт.", name: "Штука", fractional: false },
  PAIR: { short: "пар", name: "Пара", fractional: false },
  SET: { short: "компл.", name: "Комплект", fractional: false },
  PACK: { short: "упак.", name: "Упаковка", fractional: false },
  KG: { short: "кг", name: "Кілограм", fractional: true },
  G: { short: "г", name: "Грам", fractional: true },
  L: { short: "л", name: "Літр", fractional: true },
  ML: { short: "мл", name: "Мілілітр", fractional: true },
  M: { short: "м", name: "Метр", fractional: true },
  M2: { short: "м²", name: "Квадратний метр", fractional: true },
};
