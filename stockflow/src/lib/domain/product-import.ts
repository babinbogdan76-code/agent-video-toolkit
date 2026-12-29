import { isValidGtin, normalizeBarcode } from "@/lib/barcode";
import { type Numeric, dec } from "@/lib/decimal";
import type { Currency } from "@/lib/domain/currency";
import type { PermissionKey } from "@/lib/permissions";
import { normalizeSearch } from "@/lib/search";
import type { Unit } from "@/lib/units";

/**
 * Розбір таблиці товарів: які бувають стовпці, як їх упізнати і як перевірити кожну клітинку.
 * Назви стовпців збігаються з експортом товарів, тому вивантажений файл можна змінити й завантажити назад.
 */
export const IMPORT_FIELDS = [
  {
    key: "name",
    label: "Назва",
    hint: "Обов'язково. Рядки з однаковою назвою стають варіантами одного товару",
    aliases: ["назва товару", "найменування", "товар", "name", "product", "title", "наименование", "название"],
  },
  {
    key: "sku",
    label: "Артикул",
    hint: "Унікальний код товару. Якщо порожньо, номер створиться автоматично",
    aliases: ["sku", "артикул sku", "код", "код товару", "article", "код товара"],
  },
  {
    key: "barcode",
    label: "Штрихкод",
    hint: "Цифри штрихкоду без пробілів",
    aliases: ["штрих код", "barcode", "ean", "ean13", "gtin", "upc"],
  },
  {
    key: "category",
    label: "Категорія",
    hint: "Якщо такої категорії немає, вона буде створена",
    aliases: ["category", "група", "группа", "категория", "розділ"],
  },
  {
    key: "subcategory",
    label: "Підкатегорія",
    hint: "Потребує заповненої категорії",
    aliases: ["subcategory", "підгрупа", "подкатегория"],
  },
  {
    key: "supplier",
    label: "Постачальник",
    hint: "Якщо такого постачальника немає, він буде створений",
    aliases: ["supplier", "vendor", "поставщик"],
  },
  {
    key: "unit",
    label: "Одиниця",
    hint: "шт., пар, компл., упак., кг, г, л, мл, м, м². Якщо порожньо, шт.",
    aliases: ["одиниця виміру", "од", "од вим", "unit", "единица", "ед изм"],
  },
  { key: "color", label: "Колір", hint: "Ознака варіанта", aliases: ["color", "colour", "цвет"] },
  { key: "size", label: "Розмір", hint: "Ознака варіанта", aliases: ["size", "размер"] },
  { key: "model", label: "Модель", hint: "Ознака варіанта", aliases: ["model"] },
  { key: "configuration", label: "Комплектація", hint: "Ознака варіанта", aliases: ["configuration", "комплектация"] },
  {
    key: "purchasePrice",
    label: "Закупівельна ціна",
    hint: "Ціна закупівлі однієї одиниці",
    needs: "costs.view",
    aliases: ["ціна закупівлі", "закупка", "собівартість", "purchase price", "cost", "закупочная цена"],
  },
  {
    key: "purchaseCurrency",
    label: "Валюта закупівлі",
    hint: "UAH, USD, EUR або CNY. Якщо порожньо, UAH",
    needs: "costs.view",
    aliases: ["purchase currency", "валюта закупки"],
  },
  {
    key: "salePrice",
    label: "Ціна продажу",
    hint: "Ціна продажу однієї одиниці",
    aliases: ["ціна", "продажна ціна", "роздрібна ціна", "price", "sale price", "цена", "цена продажи"],
  },
  {
    key: "saleCurrency",
    label: "Валюта продажу",
    hint: "UAH, USD, EUR або CNY. Якщо порожньо, UAH",
    aliases: ["валюта", "currency", "sale currency"],
  },
  {
    key: "quantity",
    label: "Кількість",
    hint: "Початковий залишок нового товару на основному складі. Для наявних товарів не змінюється",
    needs: "stock.adjust",
    aliases: ["залишок", "к сть", "кть", "quantity", "qty", "stock", "количество", "остаток"],
  },
  {
    key: "minStock",
    label: "Мінімальний залишок",
    hint: "Коли залишок стане таким або меншим, з'явиться сповіщення",
    aliases: ["мінімум", "min stock", "минимальный остаток"],
  },
  {
    key: "weightKg",
    label: "Вага, кг",
    hint: "Вага однієї одиниці, потрібна для розподілу доставки",
    aliases: ["вага", "weight", "weight kg", "вес"],
  },
  {
    key: "storageLocation",
    label: "Місце зберігання",
    hint: "Полиця, стелаж або коробка",
    aliases: ["місце", "полиця", "location", "место"],
  },
  { key: "description", label: "Опис", hint: "Опис товару", aliases: ["description", "описание"] },
  {
    key: "notes",
    label: "Примітки",
    hint: "Внутрішні примітки",
    aliases: ["примітка", "notes", "коментар", "примечание"],
  },
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];

/** Стовпці, які людина має право завантажити. Решти у файлі для неї наче немає. */
export const importFields = (permissions: ReadonlySet<PermissionKey>) =>
  IMPORT_FIELDS.filter((field) => !("needs" in field) || permissions.has(field.needs));

/** Поле товару до номера стовпця у файлі. */
export type ImportMapping = Partial<Record<ImportField, number>>;

const headerKey = (header: string): string =>
  normalizeSearch(header)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const HEADERS = new Map<string, ImportField>(
  IMPORT_FIELDS.flatMap(({ key, label, aliases }) =>
    [label, ...aliases].map((name) => [headerKey(name), key] as const),
  ),
);

/** Пропонує відповідність стовпців за їхніми назвами. Користувач бачить її і може змінити. */
export function suggestMapping(columns: readonly string[]): ImportMapping {
  const mapping: ImportMapping = {};
  columns.forEach((column, index) => {
    const field = HEADERS.get(headerKey(column));
    if (field && mapping[field] === undefined) mapping[field] = index;
  });
  return mapping;
}

export interface ImportRow {
  /** Номер рядка у файлі, рахуючи заголовок першим: саме його видно в Excel. */
  line: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  category: string | null;
  subcategory: string | null;
  supplier: string | null;
  unit: Unit | null;
  color: string | null;
  size: string | null;
  model: string | null;
  configuration: string | null;
  purchasePrice: string | null;
  purchaseCurrency: Currency | null;
  salePrice: string | null;
  saleCurrency: Currency | null;
  quantity: string | null;
  minStock: string | null;
  weightKg: string | null;
  storageLocation: string | null;
  description: string | null;
  notes: string | null;
  errors: string[];
}

const CURRENCY_NAMES: Record<string, Currency> = {
  uah: "UAH",
  грн: "UAH",
  "₴": "UAH",
  гривня: "UAH",
  гривна: "UAH",
  usd: "USD",
  $: "USD",
  долар: "USD",
  доллар: "USD",
  eur: "EUR",
  "€": "EUR",
  євро: "EUR",
  евро: "EUR",
  cny: "CNY",
  "¥": "CNY",
  rmb: "CNY",
  юань: "CNY",
};

const UNIT_NAMES: Record<string, Unit> = {
  шт: "PCS",
  штука: "PCS",
  штук: "PCS",
  pcs: "PCS",
  пар: "PAIR",
  пара: "PAIR",
  компл: "SET",
  комплект: "SET",
  набір: "SET",
  упак: "PACK",
  упаковка: "PACK",
  уп: "PACK",
  кг: "KG",
  kg: "KG",
  кілограм: "KG",
  г: "G",
  гр: "G",
  грам: "G",
  g: "G",
  л: "L",
  літр: "L",
  l: "L",
  мл: "ML",
  мілілітр: "ML",
  ml: "ML",
  м: "M",
  метр: "M",
  m: "M",
  "м²": "M2",
  м2: "M2",
  "кв м": "M2",
  "квадратний метр": "M2",
};

const lookup = <T>(table: Record<string, T>, value: string): T | undefined =>
  table[value.trim().toLowerCase().replace(/\.+$/, "").replace(/\s+/g, " ")];

/** «1 234,50», «1,234.50», «120 грн» і «1.2E+3» дають звичайне число. null означає, що це не число. */
export function parseNumber(text: string): string | null {
  let value = text
    .replace(/[\s\u00a0\u202f'’]/g, "")
    .replace(/(грн\.?|uah|usd|eur|cny|₴|\$|€|¥|шт\.?|кг)$/i, "")
    .replace(/^[₴$€¥]/, "");
  const comma = value.lastIndexOf(",");
  const dot = value.lastIndexOf(".");
  if (comma >= 0 && dot >= 0)
    value = comma > dot ? value.replace(/\./g, "").replace(",", ".") : value.replace(/,/g, "");
  else value = value.replace(",", ".");
  return /^-?\d+(\.\d+)?(e[+-]?\d{1,2})?$/i.test(value) ? dec(value).toFixed() : null;
}

/** Excel любить показувати довгі штрихкоди як 4,82E+12. Повертаємо всі цифри. */
const parseCode = (text: string): string =>
  /^\d+([.,]\d+)?e\+?\d{1,2}$/i.test(text) ? dec(text.replace(",", ".")).toFixed(0) : text;

const attributeKeys = ["color", "size", "model", "configuration"] as const;

export const variantKey = (row: Record<(typeof attributeKeys)[number], string | null>): string =>
  attributeKeys.map((key) => normalizeSearch(row[key] ?? "")).join("|");
export const hasAttributes = (row: Record<(typeof attributeKeys)[number], string | null>): boolean =>
  attributeKeys.some((key) => row[key]);

const LIMITS: Partial<Record<ImportField, number>> = {
  name: 200,
  sku: 64,
  barcode: 64,
  category: 80,
  subcategory: 80,
  supplier: 160,
  color: 60,
  size: 60,
  model: 60,
  configuration: 120,
  storageLocation: 80,
  description: 4000,
  notes: 2000,
};

/** Перетворює рядки файлу на товари й одразу пояснює, що в кожному рядку не так. */
export function parseRows(rows: readonly (readonly string[])[], mapping: ImportMapping, firstLine = 2): ImportRow[] {
  return rows.map((cells, index) => {
    const errors: string[] = [];
    const label = (field: ImportField): string => IMPORT_FIELDS.find((f) => f.key === field)!.label;
    const text = (field: ImportField): string | null => {
      const column = mapping[field];
      // Апостроф на початку додає експорт, щоб Excel не прийняв текст за формулу.
      const value = (column === undefined ? "" : (cells[column] ?? "")).trim().replace(/^'(?=[=+\-@])/, "");
      if (value === "") return null;
      const limit = LIMITS[field];
      if (limit && value.length > limit) {
        errors.push(`${label(field)}: не більше ${limit} символів`);
        return value.slice(0, limit);
      }
      return value;
    };
    const number = (
      field: ImportField,
      options: { scale: number; positive?: boolean; max?: Numeric },
    ): string | null => {
      const raw = text(field);
      if (raw === null) return null;
      const value = parseNumber(raw);
      if (value === null) errors.push(`${label(field)}: «${raw.slice(0, 30)}» не є числом`);
      else if (dec(value).isNegative()) errors.push(`${label(field)}: не може бути від'ємним`);
      else if (options.positive && dec(value).isZero()) return null;
      else if (dec(value).greaterThan(dec(options.max ?? 999_999_999))) errors.push(`${label(field)}: завелике число`);
      else return dec(value).toDecimalPlaces(options.scale).toFixed();
      return null;
    };
    const choice = <T>(field: ImportField, table: Record<string, T>): T | null => {
      const raw = text(field);
      if (raw === null) return null;
      const value = lookup(table, raw);
      if (value === undefined) errors.push(`${label(field)}: невідоме значення «${raw.slice(0, 30)}»`);
      return value ?? null;
    };

    const name = text("name") ?? "";
    if (!name) errors.push("Немає назви товару");
    const rawBarcode = text("barcode");
    const barcode = rawBarcode === null ? null : normalizeBarcode(parseCode(rawBarcode));
    if (barcode && /^\d{13}$/.test(barcode) && !isValidGtin(barcode))
      errors.push(`Штрихкод ${barcode}: неправильна контрольна цифра`);
    const rawSku = text("sku");
    const category = text("category");
    const subcategory = text("subcategory");
    if (subcategory && !category) errors.push("Підкатегорію вказано без категорії");
    return {
      line: index + firstLine,
      name,
      sku: rawSku === null ? null : parseCode(rawSku),
      barcode,
      category,
      subcategory,
      supplier: text("supplier"),
      unit: choice("unit", UNIT_NAMES),
      color: text("color"),
      size: text("size"),
      model: text("model"),
      configuration: text("configuration"),
      purchasePrice: number("purchasePrice", { scale: 4 }),
      purchaseCurrency: choice("purchaseCurrency", CURRENCY_NAMES),
      salePrice: number("salePrice", { scale: 2 }),
      saleCurrency: choice("saleCurrency", CURRENCY_NAMES),
      quantity: number("quantity", { scale: 3, positive: true, max: 9_999_999 }),
      minStock: number("minStock", { scale: 3, max: 9_999_999 }),
      weightKg: number("weightKg", { scale: 4, positive: true, max: 100_000 }),
      storageLocation: text("storageLocation"),
      description: text("description"),
      notes: text("notes"),
      errors,
    };
  });
}

/** Позначає рядки, які повторюють артикул, штрихкод або варіант, що вже був у цьому файлі вище. */
export function markFileDuplicates(rows: ImportRow[]): void {
  const seen = {
    sku: new Map<string, number>(),
    barcode: new Map<string, number>(),
    variant: new Map<string, number>(),
  };
  const check = (table: Map<string, number>, key: string, row: ImportRow, message: (line: number) => string): void => {
    const first = table.get(key);
    if (first === undefined) table.set(key, row.line);
    else row.errors.push(message(first));
  };
  for (const row of rows) {
    if (row.sku)
      check(
        seen.sku,
        normalizeSearch(row.sku),
        row,
        (line) => `Артикул ${row.sku} повторюється, вперше в рядку ${line}`,
      );
    if (row.barcode)
      check(seen.barcode, row.barcode, row, (line) => `Штрихкод ${row.barcode} повторюється, вперше в рядку ${line}`);
    if (row.name) {
      check(seen.variant, `${normalizeSearch(row.name)}#${variantKey(row)}`, row, (line) =>
        hasAttributes(row)
          ? `Такий самий варіант уже є в рядку ${line}`
          : `Товар із такою назвою вже є в рядку ${line}. Для варіантів вкажіть колір, розмір, модель або комплектацію`,
      );
    }
  }
}
