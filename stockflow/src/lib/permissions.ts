/**
 * Довідник дозволів. Має збігатися з таблицею permissions, яку наповнює міграція
 * (рівність перевіряє tests/integration/access.test.ts).
 *
 * Цей файл можна імпортувати в інтерфейсі, щоб сховати недоступні дії. Рішення про доступ
 * завжди ухвалює сервер: див. src/server/api/route.ts і src/server/auth/context.ts.
 */
export const PERMISSIONS = [
  {
    key: "dashboard.view",
    group: "overview",
    name: "Головна панель",
    description: "Показники продажів і залишків на головній",
  },
  {
    key: "products.view",
    group: "products",
    name: "Перегляд товарів",
    description: "Каталог, ціни продажу, пошук і сканування",
  },
  {
    key: "products.manage",
    group: "products",
    name: "Керування товарами",
    description: "Додавання, зміна та архівування товарів, категорій і фото",
  },
  {
    key: "products.delete",
    group: "products",
    name: "Видалення товарів",
    description: "Остаточне видалення товарів без історії",
  },
  {
    key: "costs.view",
    group: "products",
    name: "Закупівельні ціни",
    description: "Закупівельні ціни, собівартість і націнка",
  },
  { key: "sales.create", group: "sales", name: "Продаж", description: "Оформлення чеків і перегляд власних чеків" },
  { key: "sales.discount", group: "sales", name: "Знижки", description: "Знижки на товар і на весь чек" },
  { key: "sales.viewAll", group: "sales", name: "Усі чеки", description: "Перегляд чеків усіх працівників" },
  { key: "returns.create", group: "sales", name: "Повернення та обмін", description: "Оформлення повернень і обмінів" },
  { key: "stock.view", group: "stock", name: "Перегляд складу", description: "Залишки та журнал руху товарів" },
  {
    key: "stock.adjust",
    group: "stock",
    name: "Складські операції",
    description: "Надходження без закупівлі, списання, коригування",
  },
  { key: "stock.transfer", group: "stock", name: "Переміщення", description: "Переміщення товарів між складами" },
  {
    key: "inventory.count",
    group: "stock",
    name: "Підрахунок",
    description: "Створення інвентаризації та внесення фактичної кількості",
  },
  {
    key: "inventory.approve",
    group: "stock",
    name: "Підтвердження інвентаризації",
    description: "Застосування результатів до залишків",
  },
  { key: "purchases.view", group: "purchases", name: "Перегляд закупівель", description: "Список і деталі закупівель" },
  {
    key: "purchases.manage",
    group: "purchases",
    name: "Керування закупівлями",
    description: "Створення, зміна та скасування закупівель",
  },
  {
    key: "purchases.receive",
    group: "purchases",
    name: "Отримання товару",
    description: "Оприбуткування закупівель на склад",
  },
  {
    key: "purchases.pay",
    group: "purchases",
    name: "Оплата постачальникам",
    description: "Реєстрація та анулювання платежів за закупівлями",
  },
  {
    key: "suppliers.view",
    group: "purchases",
    name: "Перегляд постачальників",
    description: "Контакти та історія закупівель",
  },
  {
    key: "suppliers.manage",
    group: "purchases",
    name: "Керування постачальниками",
    description: "Додавання, зміна та архівування постачальників",
  },
  {
    key: "finance.view",
    group: "finance",
    name: "Фінанси та звіти",
    description: "Прибуток, рух грошей, борги, фінансові звіти",
  },
  { key: "expenses.manage", group: "finance", name: "Витрати", description: "Додавання, зміна та видалення витрат" },
  { key: "data.import", group: "data", name: "Імпорт", description: "Завантаження товарів із CSV та XLSX" },
  { key: "data.export", group: "data", name: "Експорт", description: "Вивантаження даних у CSV та XLSX" },
  { key: "users.manage", group: "admin", name: "Користувачі та ролі", description: "Запрошення, ролі та дозволи" },
  {
    key: "settings.manage",
    group: "admin",
    name: "Налаштування",
    description: "Організація, склади, курси, облік собівартості",
  },
  { key: "audit.view", group: "admin", name: "Журнал дій", description: "Перегляд критичних дій користувачів" },
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number]["key"];

export const PERMISSION_KEYS: readonly PermissionKey[] = PERMISSIONS.map((permission) => permission.key);

export const PERMISSION_GROUPS: Record<(typeof PERMISSIONS)[number]["group"], string> = {
  overview: "Огляд",
  products: "Товари",
  sales: "Продажі",
  stock: "Склад",
  purchases: "Закупівлі та постачальники",
  finance: "Фінанси",
  data: "Дані",
  admin: "Адміністрування",
};

export const ROLE_KEYS = ["OWNER", "ADMIN", "MANAGER", "EMPLOYEE"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_NAMES: Record<RoleKey, string> = {
  OWNER: "Власник",
  ADMIN: "Адміністратор",
  MANAGER: "Менеджер",
  EMPLOYEE: "Працівник",
};

export const ROLE_DESCRIPTIONS: Record<RoleKey, string> = {
  OWNER: "Повний доступ: фінанси, закупівельні ціни, користувачі та налаштування.",
  ADMIN: "Товари, склад і продажі. Закупівлі вмикаються окремими дозволами.",
  MANAGER: "Продажі, товари та залишки.",
  EMPLOYEE: "Продажі та перегляд дозволених категорій товарів.",
};

/** Права, з якими створюється нова організація. Власник може змінити права всіх ролей, крім своєї. */
export const DEFAULT_ROLE_PERMISSIONS: Record<RoleKey, readonly PermissionKey[]> = {
  OWNER: PERMISSION_KEYS,
  ADMIN: [
    "dashboard.view",
    "products.view",
    "products.manage",
    "products.delete",
    "sales.create",
    "sales.discount",
    "sales.viewAll",
    "returns.create",
    "stock.view",
    "stock.adjust",
    "stock.transfer",
    "inventory.count",
    "inventory.approve",
    "suppliers.view",
    "suppliers.manage",
    "data.import",
    "data.export",
  ],
  MANAGER: [
    "dashboard.view",
    "products.view",
    "products.manage",
    "sales.create",
    "sales.discount",
    "sales.viewAll",
    "returns.create",
    "stock.view",
    "inventory.count",
  ],
  EMPLOYEE: ["products.view", "sales.create"],
};

/**
 * Дозволи, які втрачають сенс без базового: наприклад, оформити закупівлю неможливо, не бачачи закупівель.
 * Під час збереження ролі базовий дозвіл додається автоматично.
 */
export const PERMISSION_REQUIRES: Partial<Record<PermissionKey, readonly PermissionKey[]>> = {
  "products.manage": ["products.view"],
  "products.delete": ["products.view", "products.manage"],
  "costs.view": ["products.view"],
  "sales.create": ["products.view"],
  "sales.discount": ["products.view", "sales.create"],
  "returns.create": ["products.view", "sales.create"],
  "stock.view": ["products.view"],
  "stock.adjust": ["products.view", "stock.view"],
  "stock.transfer": ["products.view", "stock.view"],
  "inventory.count": ["products.view", "stock.view"],
  "inventory.approve": ["products.view", "stock.view", "inventory.count"],
  "purchases.view": ["products.view", "costs.view", "suppliers.view"],
  "purchases.manage": ["products.view", "costs.view", "suppliers.view", "purchases.view"],
  "purchases.receive": ["products.view", "costs.view", "suppliers.view", "purchases.view"],
  "purchases.pay": ["products.view", "costs.view", "suppliers.view", "purchases.view"],
  "suppliers.manage": ["suppliers.view"],
  "finance.view": ["products.view", "costs.view"],
  "expenses.manage": ["products.view", "costs.view", "finance.view"],
  "data.import": ["products.view", "products.manage"],
  "data.export": ["products.view"],
};

export function withRequiredPermissions(keys: Iterable<PermissionKey>): PermissionKey[] {
  const result = new Set<PermissionKey>();
  for (const key of keys) {
    result.add(key);
    for (const required of PERMISSION_REQUIRES[key] ?? []) result.add(required);
  }
  return PERMISSION_KEYS.filter((key) => result.has(key));
}

/**
 * Дозволи, які показують дані всієї організації. Вони не діють для працівника, якому відкрито лише окремі
 * категорії: інакше зведені суми та чужі чеки обходили б обмеження.
 */
export const SCOPE_INCOMPATIBLE: ReadonlySet<PermissionKey> = new Set<PermissionKey>([
  "dashboard.view",
  "sales.viewAll",
  "inventory.count",
  "inventory.approve",
  "purchases.view",
  "purchases.manage",
  "purchases.receive",
  "purchases.pay",
  "suppliers.view",
  "suppliers.manage",
  "finance.view",
  "expenses.manage",
  "data.import",
  "data.export",
  "users.manage",
  "settings.manage",
  "audit.view",
]);
