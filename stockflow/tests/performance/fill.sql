-- Велика крамниця для вимірів: 6 000 товарів (9 000 позицій), 80 000 чеків, 2 000 повернень і 1 200 закупівель за три роки.
-- Дані узгоджені: ланцюжок журналу рухів, залишки та суми чеків проходять «Перевірку обліку».
-- Організація, склад і користувач уже створені звичайною реєстрацією; параметри передає run.ts.
SET LOCAL session_replication_role = replica;
SET LOCAL work_mem = '256MB';

CREATE TEMP TABLE ctx ON COMMIT DROP AS
SELECT current_setting('perf.tenant')::uuid AS tenant, current_setting('perf.user')::uuid AS usr, now() - interval '3 years' AS start,
  (SELECT id FROM warehouses WHERE tenant_id = current_setting('perf.tenant')::uuid AND is_default) AS warehouse;

-- Однакові «випадкові» числа від 0 до 1 у кожному запуску.
CREATE FUNCTION pg_temp.rnd(seed text) RETURNS double precision LANGUAGE sql IMMUTABLE AS $$
  SELECT (('x' || substr(md5(seed), 1, 8))::bit(32)::bigint)::double precision / 4294967296 $$;
CREATE FUNCTION pg_temp.uid(at timestamptz, seed text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT (lpad(to_hex((extract(epoch FROM at) * 1000)::bigint), 12, '0') || '7' || substr(md5(seed), 1, 3) || '8' || substr(md5(seed), 4, 15))::uuid $$;

-- ── Каталог ──
INSERT INTO categories (id, tenant_id, name, sort_order, updated_at)
SELECT pg_temp.uid(start, 'c' || n), tenant, 'Розділ ' || n, n, now() FROM ctx, generate_series(1, 40) n;
INSERT INTO categories (id, tenant_id, parent_id, name, sort_order, updated_at)
SELECT pg_temp.uid(start, 'cc' || n || '-' || k), tenant, pg_temp.uid(start, 'c' || n), 'Розділ ' || n || '.' || k, k, now() FROM ctx, generate_series(1, 40) n, generate_series(1, 3) k;
INSERT INTO suppliers (id, tenant_id, name, currency, updated_at)
SELECT pg_temp.uid(start, 's' || n), tenant, 'Постачальник ' || n, CASE WHEN n % 3 = 0 THEN 'CNY' ELSE 'UAH' END::"CurrencyCode", now() FROM ctx, generate_series(1, 60) n;
INSERT INTO warehouses (id, tenant_id, name, updated_at)
SELECT pg_temp.uid(start, 'w' || n), tenant, 'Склад ' || n, now() FROM ctx, generate_series(2, 3) n;

INSERT INTO products (id, tenant_id, name, category_id, supplier_id, unit, created_by, created_at, updated_at)
SELECT pg_temp.uid(start + n * interval '1 minute', 'p' || n), tenant,
  (ARRAY['Чохол','Кабель','Зарядний пристрій','Навушники','Захисне скло','Чашка','Тарілка','Рушник','Лампа','Рюкзак','Гаманець','Ліхтарик','Термос','Ніж','Дошка','Органайзер','Килимок','Тримач','Адаптер','Акумулятор'])[1 + n % 20] || ' ' ||
  (ARRAY['силіконовий','шкіряний','керамічний','бездротовий','складаний','дитячий','водонепроникний','компактний','дорожній','класичний','дерев''яний','туристичний'])[1 + (n / 20) % 12] || ' ' || (100 + n),
  pg_temp.uid(start, 'cc' || (1 + n % 40) || '-' || (1 + n % 3)), pg_temp.uid(start, 's' || (1 + n % 60)), 'PCS', usr, start + n * interval '1 minute', now()
FROM ctx, generate_series(1, 6000) n;

CREATE TEMP TABLE v ON COMMIT DROP AS
SELECT row_number() OVER (ORDER BY md5(p.n || '-' || k)) AS n, pg_temp.uid(start + p.n * interval '1 minute', 'v' || p.n || '-' || k) AS id,
  pg_temp.uid(start + p.n * interval '1 minute', 'p' || p.n) AS product_id, p.n AS product, k AS variant,
  round((40 + 900 * pg_temp.rnd('price' || p.n))::numeric, 0) AS price, round((20 + 450 * pg_temp.rnd('price' || p.n))::numeric, 0) AS cost
FROM ctx, generate_series(1, 6000) AS p(n), LATERAL generate_series(1, CASE WHEN p.n % 4 = 0 THEN 3 ELSE 1 END) k;
CREATE UNIQUE INDEX ON v (n);
CREATE UNIQUE INDEX ON v (id);
ANALYZE v;

INSERT INTO product_variants (id, tenant_id, product_id, sku, barcode, color, purchase_price, sale_price, min_stock, sort_order, created_at, updated_at)
SELECT v.id, tenant, v.product_id, 'SF-' || lpad(v.n::text, 5, '0'), CASE WHEN v.n % 5 > 0 THEN '482' || lpad(v.n::text, 10, '0') END,
  CASE WHEN v.product % 4 = 0 THEN (ARRAY['Чорний','Білий','Синій'])[v.variant] END, v.cost, v.price, CASE WHEN v.n % 3 = 0 THEN 5 ELSE 0 END, v.variant, start, now()
FROM ctx, v;
UPDATE product_variants SET search_text = COALESCE(sf_variant_search_text(product_id, sku, barcode, color, size, model, configuration), '') WHERE tenant_id = (SELECT tenant FROM ctx);
INSERT INTO document_counters (tenant_id, type, last_value) SELECT tenant, 'PRODUCT', 9000 FROM ctx ON CONFLICT (tenant_id, type) DO UPDATE SET last_value = 9000;

-- ── Чеки: популярність товарів нерівномірна, продажі зростають щороку ──
CREATE TEMP TABLE s ON COMMIT DROP AS
SELECT n, start + (now() - start - interval '5 minutes') * power(n / 80000.0, 0.8) AS at FROM ctx, generate_series(1, 80000) n;
CREATE TEMP TABLE si ON COMMIT DROP AS
SELECT DISTINCT ON (s.n, v.n) s.n AS sale, s.at, k, v.id AS variant_id, v.product, v.price, v.cost, (1 + floor(3 * pg_temp.rnd('q' || s.n || '-' || k)))::numeric AS quantity
FROM s, LATERAL generate_series(1, 1 + s.n % 4) k, LATERAL (SELECT 1 + floor(9000 * power(pg_temp.rnd('i' || s.n || '-' || k), 2.5))::int AS pick) r JOIN v ON v.n = r.pick;
CREATE INDEX ON si (sale);
CREATE INDEX ON si (variant_id);
ANALYZE si;

INSERT INTO sales (id, tenant_id, number, warehouse_id, subtotal, total, cost_total, items_quantity, created_by, sold_at, created_at)
SELECT pg_temp.uid(s.at, 'sale' || s.n), tenant, 'Ч-' || lpad(s.n::text, 5, '0'), warehouse, t.total, t.total, t.cost, t.quantity, usr, s.at, s.at
FROM ctx, s JOIN (SELECT sale, sum(quantity * price) AS total, sum(quantity * cost) AS cost, sum(quantity) AS quantity FROM si GROUP BY sale) t ON t.sale = s.n;
INSERT INTO sale_items (id, tenant_id, sale_id, variant_id, product_name, sku, unit, quantity, unit_price, total, unit_cost, cost_total, sort_order)
SELECT pg_temp.uid(si.at, 'item' || si.sale || '-' || si.k), tenant, pg_temp.uid(si.at, 'sale' || si.sale), si.variant_id, p.name, pv.sku, p.unit, si.quantity, si.price, si.quantity * si.price, si.cost, si.quantity * si.cost, si.k
FROM ctx, si JOIN product_variants pv ON pv.id = si.variant_id JOIN products p ON p.id = pv.product_id;
UPDATE sales s SET search_text = sf_normalize(s.number || ' ' || i.names)
FROM (SELECT sale_id, string_agg(product_name || ' ' || sku, ' ' ORDER BY sort_order) AS names FROM sale_items WHERE tenant_id = (SELECT tenant FROM ctx) GROUP BY sale_id) i WHERE i.sale_id = s.id;
INSERT INTO payments (id, tenant_id, direction, kind, method, amount, currency, amount_base, sale_id, paid_at, created_by, created_at)
SELECT pg_temp.uid(sold_at, 'pay' || number), tenant_id, 'IN', 'SALE', CASE WHEN right(number, 1) < '6' THEN 'CASHLESS' ELSE 'CASH' END::"PaymentMethod", total, 'UAH', total, id, sold_at, created_by, sold_at
FROM sales WHERE tenant_id = (SELECT tenant FROM ctx);
INSERT INTO document_counters (tenant_id, type, last_value) SELECT tenant, 'SALE', 80000 FROM ctx ON CONFLICT (tenant_id, type) DO UPDATE SET last_value = 80000;

-- ── Повернення: одна одиниця першого товару в кожному сороковому чеку, кожна четверта пошкоджена ──
CREATE TEMP TABLE r ON COMMIT DROP AS
SELECT DISTINCT ON (sale) sale, sale / 40 AS n, k, variant_id, price, cost, quantity, at AS sold_at, at + interval '2 minutes' AS at, sale % 160 > 0 AS restocked
FROM si WHERE sale % 40 = 0 ORDER BY sale, k;
INSERT INTO returns (id, tenant_id, number, sale_id, warehouse_id, settlement, reason, total, cost_total, created_by, returned_at, created_at, search_text)
SELECT pg_temp.uid(at, 'ret' || n), tenant, 'ПВ-' || lpad(n::text, 5, '0'), pg_temp.uid(sold_at, 'sale' || sale), warehouse, 'REFUND', CASE WHEN restocked THEN 'NOT_SUITABLE' ELSE 'DAMAGED' END::"ReturnReason",
  price, CASE WHEN restocked THEN cost ELSE 0 END, usr, at, at,
  sf_normalize(concat_ws(' ', 'ПВ-' || lpad(n::text, 5, '0'), 'Ч-' || lpad(sale::text, 5, '0'), (SELECT product_name || ' ' || sku FROM sale_items i WHERE i.id = pg_temp.uid(sold_at, 'item' || sale || '-' || k)))) FROM ctx, r;
INSERT INTO return_items (id, tenant_id, return_id, sale_item_id, variant_id, quantity, condition, restocked, total, cost_total)
SELECT pg_temp.uid(at, 'reti' || n), tenant, pg_temp.uid(at, 'ret' || n), pg_temp.uid(sold_at, 'item' || sale || '-' || k), variant_id, 1, CASE WHEN restocked THEN 'RESALABLE' ELSE 'DAMAGED' END::"ReturnCondition", restocked, price, cost
FROM ctx, r;
UPDATE sale_items i SET returned_quantity = 1, returned_total = r.price, returned_cost = CASE WHEN r.restocked THEN r.cost ELSE 0 END FROM r WHERE i.id = pg_temp.uid(r.sold_at, 'item' || r.sale || '-' || r.k);
UPDATE sales s SET status = CASE WHEN s.items_quantity = 1 THEN 'RETURNED' ELSE 'PARTIALLY_RETURNED' END::"SaleStatus", returned_total = r.price, returned_cost = CASE WHEN r.restocked THEN r.cost ELSE 0 END
FROM r WHERE s.id = pg_temp.uid(r.sold_at, 'sale' || r.sale);
INSERT INTO payments (id, tenant_id, direction, kind, method, amount, currency, amount_base, return_id, paid_at, created_by, created_at)
SELECT pg_temp.uid(at, 'rpay' || n), tenant, 'OUT', 'SALE_REFUND', 'CASH', price, 'UAH', price, pg_temp.uid(at, 'ret' || n), at, usr, at FROM ctx, r;
INSERT INTO document_counters (tenant_id, type, last_value) SELECT tenant, 'RETURN', 2000 FROM ctx ON CONFLICT (tenant_id, type) DO UPDATE SET last_value = 2000;

-- ── Закупівлі: 1 200 по 25 позицій, усі отримані та здебільшого оплачені ──
CREATE TEMP TABLE pi ON COMMIT DROP AS
SELECT DISTINCT ON (p.n, v.n) p.n AS purchase, start + (now() - start - interval '2 days') * (p.n / 1200.0) AS at, k, v.id AS variant_id, v.cost, (10 + floor(40 * pg_temp.rnd('pq' || p.n || '-' || k)))::numeric AS quantity
FROM ctx, generate_series(1, 1200) AS p(n), LATERAL generate_series(1, 25) k, LATERAL (SELECT 1 + floor(9000 * pg_temp.rnd('pi' || p.n || '-' || k))::int AS pick) r JOIN v ON v.n = r.pick;
INSERT INTO purchases (id, tenant_id, number, supplier_id, warehouse_id, status, order_date, subtotal, total, total_base, received_base, created_by, completed_at, created_at, updated_at)
SELECT pg_temp.uid(at, 'pur' || purchase), tenant, 'З-' || lpad(purchase::text, 5, '0'), pg_temp.uid(start, 's' || (1 + purchase % 60)), warehouse, 'RECEIVED', at::date, total, total, total, total, usr, at, at, now()
FROM ctx, (SELECT purchase, at, sum(quantity * cost) AS total FROM pi GROUP BY 1, 2) t;
INSERT INTO purchase_items (id, tenant_id, purchase_id, variant_id, quantity, unit_price, line_total, landed_total, landed_unit_cost, received_quantity, received_cost, sort_order)
SELECT pg_temp.uid(at, 'pitem' || purchase || '-' || k), tenant, pg_temp.uid(at, 'pur' || purchase), variant_id, quantity, cost, quantity * cost, quantity * cost, cost, quantity, quantity * cost, k FROM ctx, pi;
INSERT INTO purchase_receipts (id, tenant_id, purchase_id, warehouse_id, total_cost, created_by, received_at, created_at)
SELECT pg_temp.uid(created_at, 'rec' || number), tenant_id, id, warehouse_id, total, created_by, created_at, created_at FROM purchases WHERE tenant_id = (SELECT tenant FROM ctx);
INSERT INTO purchase_receipt_items (id, tenant_id, receipt_id, purchase_item_id, variant_id, quantity, unit_cost, total_cost)
SELECT pg_temp.uid(r.received_at, 'ri' || i.id), i.tenant_id, r.id, i.id, i.variant_id, i.quantity, i.unit_price, i.line_total
FROM purchase_items i JOIN purchase_receipts r ON r.purchase_id = i.purchase_id WHERE i.tenant_id = (SELECT tenant FROM ctx);
INSERT INTO payments (id, tenant_id, direction, kind, method, amount, currency, amount_base, settled_amount, purchase_id, paid_at, created_by, created_at)
SELECT pg_temp.uid(created_at, 'ppay' || number), tenant_id, 'OUT', 'PURCHASE', 'CASHLESS', total, 'UAH', total, total, id, created_at, created_by, created_at
FROM purchases WHERE tenant_id = (SELECT tenant FROM ctx) AND right(number, 1) <> '7';
INSERT INTO document_counters (tenant_id, type, last_value) SELECT tenant, 'PURCHASE', 1200 FROM ctx ON CONFLICT (tenant_id, type) DO UPDATE SET last_value = 1200;

-- ── Журнал рухів: початковий залишок, закупівлі, продажі, повернення та 1 000 списань. Кожна десята позиція розпродана ──
CREATE TEMP TABLE w ON COMMIT DROP AS
SELECT v.id AS variant_id, v.cost, start + (now() - start - interval '1 hour') * (g.n / 1000.0) AS at FROM ctx, generate_series(1, 1000) AS g(n) JOIN v ON v.n = 1 + (g.n * 7) % 9000;
CREATE INDEX ON w (variant_id);
CREATE TEMP TABLE m ON COMMIT DROP AS
SELECT v.id AS variant_id, 'RECEIPT' AS type, 'MANUAL' AS reference, NULL::uuid AS reference_id, start AS at, 0 AS ord, v.cost,
  COALESCE((SELECT sum(quantity) FROM si WHERE si.variant_id = v.id), 0) + (SELECT count(*) FROM w WHERE w.variant_id = v.id) + CASE WHEN v.n % 10 = 0 THEN 0 ELSE 3 + floor(40 * pg_temp.rnd('q0' || v.n)) END AS quantity
FROM ctx, v;
INSERT INTO m SELECT variant_id, 'RECEIPT', 'PURCHASE_RECEIPT', pg_temp.uid(at, 'recЗ-' || lpad(purchase::text, 5, '0')), at, 1, cost, quantity FROM pi;
INSERT INTO m SELECT variant_id, 'SALE', 'SALE', pg_temp.uid(at, 'sale' || sale), at, 2, cost, -quantity FROM si;
INSERT INTO m SELECT variant_id, 'RETURN', 'RETURN', pg_temp.uid(at, 'ret' || n), at, 3, cost, 1 FROM r WHERE restocked;
INSERT INTO m SELECT variant_id, 'WRITE_OFF', 'MANUAL', NULL, at, 4, cost, -1 FROM w;
DELETE FROM m WHERE quantity = 0;
INSERT INTO stock_movements (id, tenant_id, warehouse_id, variant_id, type, quantity, unit_cost, total_cost, quantity_before, quantity_after, cost_before, cost_after, reference_type, reference_id, operation_id, user_id, occurred_at, created_at)
SELECT pg_temp.uid(at, 'm' || variant_id || at || ord), tenant, warehouse, variant_id, type::"StockMovementType", quantity, cost, quantity * cost, before, before + quantity, before * cost, (before + quantity) * cost,
  reference::"StockReferenceType", reference_id, COALESCE(reference_id, variant_id), usr, at, at
FROM ctx, (SELECT *, COALESCE(sum(quantity) OVER (PARTITION BY variant_id ORDER BY at, ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before FROM m) t
ORDER BY at, ord;
INSERT INTO stock_balances (tenant_id, warehouse_id, variant_id, quantity, total_cost, updated_at)
SELECT tenant_id, warehouse_id, variant_id, sum(quantity), sum(total_cost), now() FROM stock_movements WHERE tenant_id = (SELECT tenant FROM ctx) GROUP BY 1, 2, 3;

-- ── Витрати та журнал дій ──
INSERT INTO expenses (id, tenant_id, category_id, amount, amount_base, expense_date, description, created_by, created_at, updated_at)
SELECT pg_temp.uid(start, 'e' || n), tenant, c.id, a.amount, a.amount, (start + (now() - start) * (n / 3000.0))::date, 'Витрата ' || n, usr, start + (now() - start) * (n / 3000.0), now()
FROM ctx, generate_series(1, 3000) n, LATERAL (SELECT round((50 + 3000 * pg_temp.rnd('e' || n))::numeric, 2) AS amount) a,
  LATERAL (SELECT id FROM expense_categories WHERE tenant_id = tenant AND is_operating ORDER BY sort_order OFFSET n % 5 LIMIT 1) c;
INSERT INTO audit_logs (id, tenant_id, user_id, action, entity_type, entity_id, summary, created_at)
SELECT pg_temp.uid(sold_at, 'a' || number), tenant_id, created_by, 'sale.create', 'sale', id, 'Продаж ' || number || ' на ' || total || ' ₴', sold_at FROM sales WHERE tenant_id = (SELECT tenant FROM ctx) ORDER BY sold_at;
