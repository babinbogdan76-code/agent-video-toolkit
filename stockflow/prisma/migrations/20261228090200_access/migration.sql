-- Ізоляція організацій та мінімальні права доступу.
--
-- Застосунок підключається своїм логіном, а кожну транзакцію з даними організації виконує від імені ролі
-- stockflow_app (SET LOCAL ROLE). Ця роль не є власником таблиць, тому:
--   1) Row Level Security показує їй лише рядки поточної організації (app.tenant_id);
--   2) журнали вона може тільки доповнювати;
--   3) суми проведених чеків і собівартість вона змінити не може взагалі.

-- ───────────── Роль ─────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockflow_app') THEN
    CREATE ROLE stockflow_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL; -- роль щойно створила паралельна міграція іншої бази цього ж сервера
END
$$;

-- Власник бази повинен мати змогу перемикатися на обмежену роль.
DO $$
BEGIN
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    EXECUTE format('GRANT stockflow_app TO %I', current_user);
  END IF;
END
$$;

CREATE FUNCTION sf_current_tenant() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

-- ───────────── Row Level Security ─────────────
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON organizations FOR ALL TO stockflow_app
  USING (id = (SELECT sf_current_tenant()))
  WITH CHECK (id = (SELECT sf_current_tenant()));

DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables i USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND i.table_type = 'BASE TABLE'
    ORDER BY c.table_name
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO stockflow_app
         USING (tenant_id = (SELECT sf_current_tenant()))
         WITH CHECK (tenant_id = (SELECT sf_current_tenant()))', t);
  END LOOP;
END
$$;

-- Користувачів видно лише в межах своєї організації, без паролів і сесій.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY same_tenant ON users FOR SELECT TO stockflow_app
  USING (id IN (SELECT m.user_id FROM memberships m));

-- ───────────── Права ролі ─────────────
GRANT USAGE ON SCHEMA public TO stockflow_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO stockflow_app;

GRANT SELECT ON permissions TO stockflow_app;
GRANT SELECT (id, name, email, image, created_at) ON users TO stockflow_app;

GRANT SELECT, INSERT, UPDATE ON
  organizations, settings, roles, memberships, invitations, exchange_rates, warehouses, suppliers,
  stock_balances, cost_layers, document_counters, expenses, expense_categories, inventory_counts,
  notifications, idempotency_keys
TO stockflow_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  role_permissions, categories, products, product_variants, attachments,
  purchases, purchase_items, purchase_costs,
  inventory_items, notification_reads, import_jobs, cost_calculations
TO stockflow_app;

-- Постачальника, склад або категорію витрат без операцій можна видалити (зовнішні ключі не дадуть видалити зайве).
GRANT DELETE ON suppliers, warehouses, expense_categories, invitations, idempotency_keys, notifications TO stockflow_app;

-- Лише додавання: журнали та первинні документи.
GRANT SELECT, INSERT ON
  stock_movements, audit_logs, purchase_receipts, purchase_receipt_items, returns, return_items, sales, sale_items, payments
TO stockflow_app;

-- У проведеному чеку змінюється тільки інформація про повернення.
GRANT UPDATE (status, returned_total, returned_cost, comment) ON sales TO stockflow_app;
GRANT UPDATE (returned_quantity, returned_total, returned_cost) ON sale_items TO stockflow_app;
-- Помилковий платіж не редагують, а анулюють.
GRANT UPDATE (voided_at, voided_by) ON payments TO stockflow_app;

-- ───────────── Довідник дозволів ─────────────
-- Перелік має збігатися з src/lib/permissions.ts (перевіряє інтеграційний тест).
INSERT INTO permissions (key, group_key, name, description, sort_order) VALUES
  ('dashboard.view',    'overview',  'Головна панель',             'Показники продажів і залишків на головній', 10),
  ('products.view',     'products',  'Перегляд товарів',           'Каталог, ціни продажу, пошук і сканування', 20),
  ('products.manage',   'products',  'Керування товарами',         'Додавання, зміна та архівування товарів, категорій і фото', 21),
  ('products.delete',   'products',  'Видалення товарів',          'Остаточне видалення товарів без історії', 22),
  ('costs.view',        'products',  'Закупівельні ціни',          'Закупівельні ціни, собівартість і націнка', 23),
  ('sales.create',      'sales',     'Продаж',                     'Оформлення чеків і перегляд власних чеків', 30),
  ('sales.discount',    'sales',     'Знижки',                     'Знижки на товар і на весь чек', 31),
  ('sales.viewAll',     'sales',     'Усі чеки',                   'Перегляд чеків усіх працівників', 32),
  ('returns.create',    'sales',     'Повернення та обмін',        'Оформлення повернень і обмінів', 33),
  ('stock.view',        'stock',     'Перегляд складу',            'Залишки та журнал руху товарів', 40),
  ('stock.adjust',      'stock',     'Складські операції',         'Надходження без закупівлі, списання, коригування', 41),
  ('stock.transfer',    'stock',     'Переміщення',                'Переміщення товарів між складами', 42),
  ('inventory.count',   'stock',     'Підрахунок',                 'Створення інвентаризації та внесення фактичної кількості', 43),
  ('inventory.approve', 'stock',     'Підтвердження інвентаризації', 'Застосування результатів до залишків', 44),
  ('purchases.view',    'purchases', 'Перегляд закупівель',        'Список і деталі закупівель', 50),
  ('purchases.manage',  'purchases', 'Керування закупівлями',      'Створення, зміна та скасування закупівель', 51),
  ('purchases.receive', 'purchases', 'Отримання товару',           'Оприбуткування закупівель на склад', 52),
  ('purchases.pay',     'purchases', 'Оплата постачальникам',      'Реєстрація та анулювання платежів за закупівлями', 53),
  ('suppliers.view',    'purchases', 'Перегляд постачальників',    'Контакти та історія закупівель', 54),
  ('suppliers.manage',  'purchases', 'Керування постачальниками',  'Додавання, зміна та архівування постачальників', 55),
  ('finance.view',      'finance',   'Фінанси та звіти',           'Прибуток, рух грошей, борги, фінансові звіти', 60),
  ('expenses.manage',   'finance',   'Витрати',                    'Додавання, зміна та видалення витрат', 61),
  ('data.import',       'data',      'Імпорт',                     'Завантаження товарів із CSV та XLSX', 70),
  ('data.export',       'data',      'Експорт',                    'Вивантаження даних у CSV та XLSX', 71),
  ('users.manage',      'admin',     'Користувачі та ролі',        'Запрошення, ролі та дозволи', 80),
  ('settings.manage',   'admin',     'Налаштування',               'Організація, склади, курси, облік собівартості', 81),
  ('audit.view',        'admin',     'Журнал дій',                 'Перегляд критичних дій користувачів', 82);
