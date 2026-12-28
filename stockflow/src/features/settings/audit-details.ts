import { formatDate, inputNumber } from "@/lib/format";
import { COSTING_LABELS, PURCHASE_STATUS_LABELS, REMINDER_LABELS } from "@/lib/labels";
import { PERMISSIONS } from "@/lib/permissions";
import { UNIT_INFO } from "@/lib/units";

const FIELDS: Record<string, string> = {
  name: "Назва",
  timezone: "Часовий пояс",
  allowNegativeStock: "Продаж без залишку",
  address: "Адреса",
  contactName: "Контактна особа",
  phone: "Телефон",
  email: "Email",
  currency: "Валюта",
  notes: "Примітки",
  description: "Опис",
  comment: "Коментар",
  unit: "Одиниця",
  categoryId: "Категорія",
  parentId: "Батьківська категорія",
  supplierId: "Постачальник",
  warehouseId: "Склад",
  sku: "Артикул",
  barcode: "Штрихкод",
  color: "Колір",
  size: "Розмір",
  model: "Модель",
  configuration: "Комплектація",
  purchasePrice: "Закупівельна ціна",
  purchaseCurrency: "Валюта закупівлі",
  salePrice: "Ціна продажу",
  saleCurrency: "Валюта продажу",
  minStock: "Мінімальний залишок",
  weightKg: "Вага, кг",
  storageLocation: "Місце зберігання",
  sortOrder: "Порядок",
  exchangeRate: "Курс",
  amount: "Сума",
  amountBase: "Сума у гривні",
  expenseDate: "Дата",
  purchaseDate: "Дата",
  expectedDate: "Очікується",
  status: "Стан",
  role: "Роль",
  categoryScope: "Доступні категорії",
  subtotal: "Вартість товарів",
  extraTotal: "Додаткові витрати",
  total: "Разом",
  totalBase: "Разом у гривні",
  allocation: "Розподіл витрат",
  supplierInvoice: "Номер рахунку",
  method: "Метод собівартості",
  reminderFrequency: "Нагадування",
  slowMovingDays: "Днів без продажів",
  notifyLowStock: "Низький залишок",
  notifyOutOfStock: "Товар закінчився",
  notifySlowMoving: "Довго не продається",
  notifyPurchases: "Закупівлю отримано",
  notifyInventory: "Інвентаризацію завершено",
  notifyFailures: "Помилки операцій",
  notifySystem: "Системні події",
  isOperating: "Зменшує прибуток",
  payment: "Оплата",
  USD: "USD",
  EUR: "EUR",
  CNY: "CNY",
  extrasToExpenses: "Перенесено у витрати",
  positions: "Позицій",
  category: "Категорія",
  supplier: "Постачальник",
  quantity: "Кількість",
};
const VALUES: Record<string, string> = {
  true: "так",
  false: "ні",
  ACTIVE: "увімкнено",
  DISABLED: "вимкнено",
  ...PURCHASE_STATUS_LABELS,
  ...COSTING_LABELS,
  ...REMINDER_LABELS,
  ...Object.fromEntries(Object.entries(UNIT_INFO).map(([key, unit]) => [key, unit.short])),
};
const PERMISSION_NAMES = Object.fromEntries(
  PERMISSIONS.map((permission) => [permission.key, permission.name]),
) as Record<string, string>;
/** Ідентифікатори нічого не скажуть людині: показуємо лише сам факт зміни. */
const isReference = (key: string): boolean => key.endsWith("Id") || key === "categoryScope";

export interface AuditDetail {
  /** Артикул або назва, якої стосується зміна. */
  subject?: string;
  label: string;
  before?: string;
  after?: string;
}

type Json = null | string | number | boolean | Json[] | { [key: string]: Json };
const isChange = (value: Json): value is { before: Json; after: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "before" in value && "after" in value;

function readable(value: Json, timezone: string): string {
  if (value === null || value === "") return "порожньо";
  const text = String(value);
  if (VALUES[text]) return VALUES[text];
  if (/^-?\d+(\.\d+)?$/.test(text)) return inputNumber(text);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return formatDate(text, timezone, { year: true });
  return text;
}

/** Перетворює збережені зміни на рядки для людини. Невідомі ключі пропускаються, а не показуються кодом. */
export function auditDetails(changes: unknown, timezone: string): AuditDetail[] {
  const details: AuditDetail[] = [];
  const push = (key: string, value: Json, subject?: string): void => {
    const label = FIELDS[key];
    if (!label || key === "sortOrder") return;
    if (!isChange(value)) {
      if (typeof value !== "object") details.push({ subject, label, after: readable(value, timezone) });
      return;
    }
    if (isReference(key)) details.push({ subject, label, after: "змінено" });
    else
      details.push({
        subject,
        label,
        before: readable(value.before, timezone),
        after: readable(value.after, timezone),
      });
  };
  const walk = (value: Json, subject?: string): void => {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "object" && item !== null && !Array.isArray(item)) {
          const name = typeof item.sku === "string" ? item.sku : subject;
          if ("changes" in item && Array.isArray(item.changes)) {
            for (const change of item.changes)
              if (isChange(change) && "field" in change)
                push(String(change.field), { before: change.before, after: change.after }, name);
          } else if (isChange(item))
            details.push({
              subject: name,
              label: "Залишок",
              before: readable(item.before, timezone),
              after: readable(item.after, timezone),
            });
        }
      }
      return;
    }
    if (typeof value !== "object" || value === null) return;
    for (const [key, item] of Object.entries(value)) {
      if (key === "updates") walk(item, subject);
      else if ((key === "added" || key === "removed") && Array.isArray(item)) {
        if (item.length > 0)
          details.push({
            subject,
            label: key === "added" ? "Додано" : "Прибрано",
            after: item.map((name) => PERMISSION_NAMES[String(name)] ?? String(name)).join(", "),
          });
      } else if (key === "products" && Array.isArray(item)) details.push({ label: "Товари", after: item.join(", ") });
      else if (FIELDS[key]) push(key, item, subject);
      else if (typeof item === "string") details.push({ subject: key, label: item });
      else if (typeof item === "object" && item !== null && !isChange(item))
        walk(item, key === "product" ? undefined : key);
    }
  };
  walk(changes as Json);
  return details;
}
