# StockFlow: проєкт бази даних

Схема описана в `prisma/schema.prisma`. Правила, яких Prisma не вміє виражати (обмеження, тригери, Row Level Security,
права ролей), живуть у SQL-міграціях `prisma/migrations`.

## 1. Принципи

- **UUID v7** як первинні ключі: унікальні без координації та впорядковані за часом, тому індекси не фрагментуються.
- **`tenant_id`** у кожній таблиці організації.
- **Гроші**: `NUMERIC(18,2)` для документів, `NUMERIC(20,4)` для вартості запасів, `NUMERIC(18,6)` для собівартості одиниці.
- **Кількість**: `NUMERIC(18,3)`, бо товар може продаватися на вагу або метри.
- **Час**: `TIMESTAMPTZ`. Межі доби рахуються в часовому поясі організації (за замовчуванням `Europe/Kyiv`).
- **Час події і час запису** зберігаються окремо: `sold_at`, `returned_at`, `received_at`, `occurred_at` кажуть, коли це сталося, `created_at` каже, коли це записано. `updated_at` мають записи, які можна змінювати. Незмінні документи його не мають, а рядки документа створюються разом із документом і окремого часу не потребують.
- **`deleted_at` / `archived_at`** лише там, де запис треба сховати, зберігши історію: товари, варіанти, постачальники, склади, категорії витрат, витрати.

## 2. Сутності

```mermaid
erDiagram
  organizations ||--|| settings : "має"
  organizations ||--o{ memberships : ""
  users ||--o{ memberships : ""
  roles ||--o{ memberships : ""
  roles ||--o{ role_permissions : ""
  permissions ||--o{ role_permissions : ""

  categories ||--o{ categories : "підкатегорії"
  categories ||--o{ products : ""
  suppliers ||--o{ products : ""
  products ||--|{ product_variants : "SKU, ціни"
  products ||--o{ attachments : "фото"

  warehouses ||--o{ stock_balances : ""
  product_variants ||--o{ stock_balances : "залишок"
  product_variants ||--o{ stock_movements : "журнал"
  product_variants ||--o{ cost_layers : "партії FIFO"

  suppliers ||--o{ purchases : ""
  purchases ||--|{ purchase_items : ""
  purchases ||--o{ purchase_costs : "доставка, комісії"
  purchases ||--o{ purchase_receipts : "отримання"
  purchase_receipts ||--|{ purchase_receipt_items : ""
  purchase_items ||--o{ purchase_receipt_items : ""

  sales ||--|{ sale_items : ""
  sales ||--o{ returns : ""
  returns ||--|{ return_items : ""
  sale_items ||--o{ return_items : ""

  sales ||--o{ payments : ""
  returns ||--o{ payments : ""
  purchases ||--o{ payments : ""
  expenses ||--o{ payments : ""
  expense_categories ||--o{ expenses : ""

  inventory_counts ||--|{ inventory_items : ""
  product_variants ||--o{ inventory_items : ""
```

| Група | Таблиці |
|---|---|
| Вхід (Better Auth) | `users`, `sessions`, `accounts`, `verifications`, `rate_limits` |
| Доступ | `organizations`, `settings`, `memberships`, `roles`, `permissions`, `role_permissions`, `invitations` |
| Каталог | `categories`, `suppliers`, `products`, `product_variants`, `attachments`, `exchange_rates` |
| Склад | `warehouses`, `stock_balances`, `stock_movements`, `cost_layers` |
| Закупівлі | `purchases`, `purchase_items`, `purchase_costs`, `purchase_receipts`, `purchase_receipt_items` |
| Продажі | `sales`, `sale_items`, `returns`, `return_items` |
| Гроші | `payments`, `expenses`, `expense_categories` |
| Інвентаризація | `inventory_counts`, `inventory_items` |
| Службові | `audit_logs`, `notifications`, `notification_reads`, `idempotency_keys`, `document_counters`, `import_jobs`, `cost_calculations`, `backups` |

Товар без варіантів має один рядок у `product_variants`: артикул, штрихкод, ціна та залишок завжди живуть на рівні
варіанта, тому решта системи не розрізняє прості й складні товари.

## 3. Єдине джерело істини для складу

`stock_movements` є незмінним журналом. Кожен рядок містить кількість і вартість до та після операції.

```
quantity_after = quantity_before + quantity      (CHECK)
cost_after     = cost_before + total_cost        (CHECK)
quantity_before = quantity_after попереднього руху цього товару на цьому складі   (тригер stock_movements_chain)
```

`stock_balances` зберігає підсумок журналу, щоб не перераховувати його щоразу. Обидві таблиці пише одна функція
`applyStockChange` в одній транзакції:

1. `SELECT … FOR UPDATE` рядків залишку, впорядкованих за `variant_id` (однаковий порядок виключає взаємне блокування).
2. Перевірка достатності залишку.
3. Розрахунок собівартості за методом організації.
4. Вставка рухів, оновлення залишку, за FIFO також партій.

Функція бази `sf_stock_mismatches(tenant)` порівнює залишки із сумою журналу. Її викликають щоденне обслуговування
(розбіжність стає критичним сповіщенням для власника), сторінка «Перевірка обліку», перевірка відновленої резервної
копії та інтеграційні тести. Якщо розбіжність колись з'явиться, залишок перебудовується з журналу, а не навпаки.

## 4. Собівартість

**Середньозважена.** Залишок зберігає кількість `Q` і вартість `V`. Надходження додає кількість і вартість. Вибуття
кількості `q` забирає `V × q / Q`, а вибуття всього залишку забирає рівно `V`, тож похибка округлення не накопичується.

**FIFO.** Кожне надходження створює партію `cost_layers`, вибуття споживає найстаріші. Сума `remaining_cost` партій
завжди дорівнює `total_cost` залишку.

**Від'ємний залишок** можливий лише з дозволу власника. Вибуття понад залишок оцінюється за останньою відомою
собівартістю. Коли товар надходить, різниця між нею та фактичною ціною записується рухом `ADJUSTMENT` з нульовою
кількістю і потрапляє у звіт про прибуток.

**Історія не змінюється.** `sale_items.unit_cost` і `cost_total` фіксуються під час продажу. Роль застосунку не має
права `UPDATE` на ці стовпці.

## 5. Захист даних організацій

Три незалежні рівні:

1. **Код**: сервіси отримують `tenantId` лише з перевіреної сесії.
2. **Row Level Security**: `withTenant()` відкриває транзакцію, перемикається на роль `stockflow_app` і встановлює `app.tenant_id`. Політика `tenant_isolation` приховує чужі рядки навіть від запиту без фільтра.
3. **Складені зовнішні ключі** `(tenant_id, id)`: база не дасть послатися на товар, склад або документ іншої організації.

Права ролі `stockflow_app`:

| Таблиці | Дозволено |
|---|---|
| `stock_movements`, `audit_logs`, `purchase_receipts*`, `returns`, `return_items` | тільки `SELECT`, `INSERT` |
| `sales`, `sale_items`, `payments` | `SELECT`, `INSERT` і `UPDATE` лише стовпців повернення або анулювання |
| `accounts`, `sessions`, `verifications`, `rate_limits` | нічого |
| `users` | `SELECT` імені та пошти колег |
| решта | звичайна робота в межах своєї організації |

Вхід, запрошення та облік резервних копій відбуваються ще до вибору організації, тому `withTenant()` їм не підходить. Для
них є друга роль, `stockflow_auth`: облікові записи, сеанси, лічильники спроб і перелік копій вона читає та змінює. З даних
організацій бачить лише те, що потрібне для входу: назву організації, членство, ролі, запрошення, налаштування і будову
дерева категорій без назв. До товарів, продажів і грошей доступу вона не має.

Обидві ролі не мають пароля. Застосунок входить у базу або з логіном її власника, або, якщо налаштовано, під окремим
обліковим записом, якому надано лише ці дві ролі: [docs/SECURITY.md](docs/SECURITY.md#мінімальні-права-в-базі).

## 6. Тригери

| Тригер | Призначення |
|---|---|
| `stock_movements_immutable`, `audit_logs_immutable` | забороняють `UPDATE`, `DELETE` і `TRUNCATE` навіть власнику бази |
| `stock_movements_chain` | не допускає розриву ланцюжка залишків |
| `stock_balances_non_negative` | не пускає залишок у мінус без дозволу організації |
| `product_variants_search` та три пов'язані | підтримують `search_text` при зміні товару, категорії чи постачальника |

## 7. Індекси та пошук

- Списки та історія: `(tenant_id, sold_at DESC)`, `(tenant_id, seq DESC)`, `(tenant_id, order_date DESC)`, `(tenant_id, expense_date DESC)`.
- Картка товару: `(tenant_id, variant_id, seq DESC)` для журналу, `(tenant_id, variant_id)` для залишків.
- Аналітика: `(tenant_id, occurred_at)` і частковий індекс `stock_movements_losses_idx` лише для списань, інвентаризацій та коригувань.
- Коди: унікальні `(tenant_id, sku)` і `(tenant_id, barcode)`.
- Унікальність без урахування регістру для артикулів, категорій, постачальників і складів через `sf_normalize()`.

Під Row Level Security PostgreSQL бере в умову індексу лише оператори, позначені як `LEAKPROOF`: рівність UUID і
тексту, порівняння часу. Порівняння переліків (`type`, `status`) та `LIKE` до них не належать. Звідси два правила. У
складеному індексі дата стоїть одразу після `tenant_id`. Індексу за частинами слова немає, бо він ніколи не вибирався
б, а кожен запис сповільнював би: пошук переглядає варіанти однієї організації, на 13 000 позицій це 5 мс.

Нормалізація пошуку прибирає регістр і апострофи, зводить ґ до г, є до е, ї до і та ототожнює однакові на вигляд
кириличні й латинські літери: артикул «АВ-12» знаходиться з будь-якої розкладки. Нормалізований текст зберігається, а
не рахується під час запиту: `product_variants.search_text` підтримують тригери, а `sales.search_text` і
`returns.search_text` записуються разом із документом, бо після проведення він не змінюється.

Компіляцію запитів (`jit`) у з'єднаннях застосунку вимкнено: на великій історії вона тривала довше, ніж сам запит.
Виміри на 80 000 чеків і 240 000 рухів повторює `npm run test:performance`.

## 8. Транзакції та ідемпотентність

- Рівень ізоляції `READ COMMITTED` з явними блокуваннями рядків: цього достатньо для складу і не потребує повторів.
- `idempotency_keys (tenant_id, key)`: ключ вставляється на початку транзакції операції. Паралельний запит з тим самим ключем чекає завершення першого і отримує його збережений результат. Якщо перша спроба не вдалася, ключ відкочується разом з нею.
- Номери документів видає `document_counters` атомарним `INSERT … ON CONFLICT DO UPDATE … RETURNING`.

## 9. Міграції

- Локально: `npm run db:migrate`. На сервері тільки `prisma migrate deploy` (Pre-deploy Command). `prisma db push` не використовується.
- Кожна міграція має бути сумісною з попередньою версією коду: спочатку додати, перенести дані, і лише в наступному релізі прибрати старе.
- Інтеграційні тести перевіряють, що схема Prisma й міграції не розходяться і що кожна таблиця з `tenant_id` має політику RLS.
