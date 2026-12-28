-- Зміни за результатами вимірів на 80 000 чеків і 200 000 рухів (tests/performance).

-- Пошук в історії продажів і повернень переглядав назви всіх проданих товарів і нормалізував їх на льоту. Тепер
-- нормалізований текст документа (номер, коментар, назви й артикули) записується разом із ним: після проведення він
-- не змінюється.
ALTER TABLE "sales" ADD COLUMN "search_text" TEXT NOT NULL DEFAULT '';
UPDATE "sales" s SET "search_text" = sf_normalize(concat_ws(' ', s.number, s.comment, (
  SELECT string_agg(concat_ws(' ', i.product_name, i.variant_name, i.sku), ' ' ORDER BY i.sort_order)
  FROM "sale_items" i WHERE i.tenant_id = s.tenant_id AND i.sale_id = s.id
))) WHERE s."search_text" = '';

ALTER TABLE "returns" ADD COLUMN "search_text" TEXT NOT NULL DEFAULT '';
UPDATE "returns" r SET "search_text" = sf_normalize(concat_ws(' ', r.number, s.number, r.comment, (
  SELECT string_agg(concat_ws(' ', i.product_name, i.variant_name, i.sku), ' ' ORDER BY i.sort_order)
  FROM "return_items" ri JOIN "sale_items" i ON i.id = ri.sale_item_id WHERE ri.tenant_id = r.tenant_id AND ri.return_id = r.id
))) FROM "sales" s WHERE s.id = r.sale_id AND r."search_text" = '';

-- Під Row Level Security умова за переліченням (type, status) не може бути умовою індексу, бо порівняння enum не
-- позначене як LEAKPROOF. Тому дата йде в індексі одразу після організації.
DROP INDEX "stock_movements_tenant_id_type_occurred_at_idx";
CREATE INDEX "stock_movements_tenant_id_occurred_at_idx" ON "stock_movements"("tenant_id", "occurred_at");
DROP INDEX "purchases_tenant_id_status_order_date_idx";
CREATE INDEX "purchases_tenant_id_order_date_idx" ON "purchases"("tenant_id", "order_date" DESC);

-- Втрати складу шукаються за кожен період аналітики, а таких рухів мало. Умова запиту має збігатися з умовою індексу.
CREATE INDEX "stock_movements_losses_idx" ON "stock_movements" ("tenant_id", "occurred_at")
  WHERE "type" IN ('WRITE_OFF', 'INVENTORY', 'ADJUSTMENT');

-- З тієї ж причини індекс за частинами слова (LIKE '%…%') під Row Level Security не вибирається ніколи, а запис він
-- сповільнює. Пошук переглядає варіанти однієї організації: на 13 000 варіантів це 5 мс. Індекс за назвою теж зайвий,
-- бо назви впорядковуються за українською абеткою, а не за порядком сортування бази.
DROP INDEX "product_variants_search_text_idx";
DROP EXTENSION IF EXISTS pg_trgm;
DROP INDEX "products_tenant_id_archived_at_name_idx";
