-- Час запису рядка в базу для документів, які досі мали лише час самої події (продажу, повернення, отримання).
-- Для вже наявних документів час запису збігається з часом події.
ALTER TABLE "sales" ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "returns" ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "purchase_receipts" ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "inventory_counts" ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "stock_balances" ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
-- Журнал рухів незмінний навіть для міграцій: у старих рядках залишиться час цієї міграції, а час руху зберігає occurred_at.
ALTER TABLE "stock_movements" ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
-- Єдиний довідник, який можна перейменувати, але без часу останньої зміни.
ALTER TABLE "expense_categories" ADD COLUMN "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "sales" SET "created_at" = "sold_at" WHERE "created_at" <> "sold_at";
UPDATE "returns" SET "created_at" = "returned_at" WHERE "created_at" <> "returned_at";
UPDATE "purchase_receipts" SET "created_at" = "received_at" WHERE "created_at" <> "received_at";
UPDATE "inventory_counts" SET "created_at" = "started_at" WHERE "created_at" <> "started_at";
UPDATE "stock_balances" SET "created_at" = "updated_at" WHERE "created_at" <> "updated_at";
