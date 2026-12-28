-- Права для обмеженого облікового запису застосунку (docs/SECURITY.md, розділ «Мінімальні права в базі»).
--
-- Дані організацій застосунок читає і змінює від імені stockflow_app. Поза такими транзакціями йому потрібні лише вхід,
-- членство користувача, лічильники спроб і журнал резервних копій: саме це дозволено ролі stockflow_auth.
-- Обліковий запис, який отримує обидві ролі, створює scripts/migrate.ts, якщо власник задав для застосунку окремий логін.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockflow_auth') THEN
    CREATE ROLE stockflow_auth NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL; -- роль щойно створила паралельна міграція іншої бази цього ж сервера
END
$$;

GRANT USAGE ON SCHEMA public TO stockflow_auth;

-- Вхід, сеанси, відновлення пароля, захист від перебору.
GRANT SELECT, INSERT, UPDATE, DELETE ON users, accounts, sessions, verifications, rate_limits TO stockflow_auth;
-- Де працює користувач і що йому дозволено: це треба знати ще до вибору організації.
GRANT SELECT ON memberships, role_permissions, settings, invitations TO stockflow_auth;
GRANT SELECT (id, tenant_id, key, name) ON roles TO stockflow_auth;
GRANT SELECT (id, name, created_at) ON organizations TO stockflow_auth;
GRANT SELECT (id, tenant_id, parent_id) ON categories TO stockflow_auth;
-- Журнал копій. Саму копію робить обліковий запис власника бази.
GRANT SELECT, INSERT, UPDATE ON backups TO stockflow_auth;

CREATE POLICY sign_in ON users FOR ALL TO stockflow_auth USING (true) WITH CHECK (true);
CREATE POLICY sign_in ON memberships FOR SELECT TO stockflow_auth USING (true);
CREATE POLICY sign_in ON roles FOR SELECT TO stockflow_auth USING (true);
CREATE POLICY sign_in ON role_permissions FOR SELECT TO stockflow_auth USING (true);
CREATE POLICY sign_in ON organizations FOR SELECT TO stockflow_auth USING (true);
CREATE POLICY sign_in ON settings FOR SELECT TO stockflow_auth USING (true);
CREATE POLICY sign_in ON categories FOR SELECT TO stockflow_auth USING (true);
CREATE POLICY sign_in ON invitations FOR SELECT TO stockflow_auth USING (true);

-- Перевірка готовності дивиться, чи застосовано міграції. У тіньовій базі Prisma цієї таблиці немає.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    GRANT SELECT ON _prisma_migrations TO stockflow_auth;
  END IF;
END
$$;
