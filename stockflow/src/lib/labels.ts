/** Українські назви значень, які зберігаються в базі. Єдине місце для інтерфейсу, експорту та журналу. */
export const MOVEMENT_LABELS = {
  RECEIPT: "Надходження",
  SALE: "Продаж",
  RETURN: "Повернення",
  WRITE_OFF: "Списання",
  ADJUSTMENT: "Коригування",
  TRANSFER: "Переміщення",
  INVENTORY: "Інвентаризація",
} as const;
export type MovementType = keyof typeof MOVEMENT_LABELS;

export const PURCHASE_STATUS_LABELS = {
  DRAFT: "Чернетка",
  ORDERED: "Очікується",
  PARTIALLY_RECEIVED: "Частково отримано",
  RECEIVED: "Отримано",
  CANCELLED: "Скасовано",
} as const;
export type PurchaseStatus = keyof typeof PURCHASE_STATUS_LABELS;

export const PURCHASE_COST_LABELS = {
  SHIPPING: "Доставка",
  PACKAGING: "Пакування",
  COMMISSION: "Комісія",
  OTHER: "Інші витрати",
} as const;
export type PurchaseCostType = keyof typeof PURCHASE_COST_LABELS;

export const ALLOCATION_LABELS = {
  BY_VALUE: "За вартістю",
  BY_QUANTITY: "За кількістю",
  BY_WEIGHT: "За вагою",
} as const;

export const SALE_STATUS_LABELS = {
  COMPLETED: "Проведено",
  PARTIALLY_RETURNED: "Частково повернено",
  RETURNED: "Повернено",
} as const;
export type SaleStatus = keyof typeof SALE_STATUS_LABELS;

export const PAYMENT_METHOD_LABELS = { CASH: "Готівка", CASHLESS: "Безготівка", EXCHANGE: "Залік обміну" } as const;
export type PaymentMethod = keyof typeof PAYMENT_METHOD_LABELS;

export const PAYMENT_KIND_LABELS = {
  SALE: "Продаж",
  SALE_REFUND: "Повернення коштів",
  PURCHASE: "Оплата закупівлі",
  PURCHASE_REFUND: "Повернення від постачальника",
  EXPENSE: "Витрата",
} as const;

export const RETURN_REASON_LABELS = {
  NOT_SUITABLE: "Не підійшов",
  DEFECT: "Брак",
  DAMAGED: "Пошкоджений",
  WRONG_ITEM: "Не той товар",
  CHANGED_MIND: "Покупець передумав",
  OTHER: "Інша причина",
} as const;
export type ReturnReason = keyof typeof RETURN_REASON_LABELS;

export const RETURN_CONDITION_LABELS = {
  RESALABLE: "Придатний, на склад",
  DAMAGED: "Пошкоджений",
  DEFECTIVE: "Брак",
} as const;
export type ReturnCondition = keyof typeof RETURN_CONDITION_LABELS;

export const RETURN_SETTLEMENT_LABELS = { REFUND: "Повернення коштів", EXCHANGE: "Обмін" } as const;

export const INVENTORY_STATUS_LABELS = {
  IN_PROGRESS: "Триває",
  COMPLETED: "Завершено",
  CANCELLED: "Скасовано",
} as const;

export const COSTING_LABELS = { WEIGHTED_AVERAGE: "Середньозважена", FIFO: "FIFO, перша партія першою" } as const;

export const CURRENCY_NAMES = { UAH: "Гривня", USD: "Долар США", EUR: "Євро", CNY: "Юань" } as const;
/** Код і назва посеред рядка: «USD, долар США». */
export const currencyTitle = (code: keyof typeof CURRENCY_NAMES): string => {
  const name = CURRENCY_NAMES[code];
  return `${code}, ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
};

export const REMINDER_LABELS = {
  ONCE: "Один раз, коли проблема з'явилася",
  DAILY: "Нагадувати щодня",
  WEEKLY: "Нагадувати щотижня",
} as const;
