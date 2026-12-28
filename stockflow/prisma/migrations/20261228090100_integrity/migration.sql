-- Правила цілісності, які не можна виразити у schema.prisma.
-- Вони діють незалежно від застосунку: помилка в коді не зможе зіпсувати облік.

-- ───────────── 1. Нормалізація тексту для пошуку ─────────────
-- Нечутлива до регістру, апострофів, ґ/г, є/е, ї/і, й/и та до сплутаних кириличних і латинських літер
-- однакового вигляду (артикул «АВ-12» знайдеться незалежно від розкладки).
-- Такий самий алгоритм у src/lib/search.ts; їхню рівність перевіряє інтеграційний тест.
CREATE FUNCTION sf_normalize(input text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$
  SELECT btrim(regexp_replace(
    translate(
      lower(input COLLATE "und-x-icu"),
      'ґєїйёыэавекмнорстухіъ''’ʼ`´"«»',
      'гeiиeиeabekmhopctyxi'
    ),
    '\s+', ' ', 'g'
  ))
$$;

CREATE FUNCTION sf_variant_search_text(
  p_product_id uuid, p_sku text, p_barcode text, p_color text, p_size text, p_model text, p_configuration text
) RETURNS text
LANGUAGE sql STABLE
AS $$
  SELECT sf_normalize(concat_ws(' ', p.name, p_sku, p_barcode, p_color, p_size, p_model, p_configuration, c.name, pc.name, s.name))
  FROM products p
  LEFT JOIN categories c ON c.id = p.category_id
  LEFT JOIN categories pc ON pc.id = c.parent_id
  LEFT JOIN suppliers s ON s.id = p.supplier_id
  WHERE p.id = p_product_id
$$;

CREATE FUNCTION sf_variant_search_trigger() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_text := COALESCE(
    sf_variant_search_text(NEW.product_id, NEW.sku, NEW.barcode, NEW.color, NEW.size, NEW.model, NEW.configuration), '');
  RETURN NEW;
END
$$;

CREATE TRIGGER product_variants_search
  BEFORE INSERT OR UPDATE OF product_id, sku, barcode, color, size, model, configuration ON product_variants
  FOR EACH ROW EXECUTE FUNCTION sf_variant_search_trigger();

CREATE FUNCTION sf_refresh_search_trigger() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE product_variants v
  SET search_text = COALESCE(
    sf_variant_search_text(v.product_id, v.sku, v.barcode, v.color, v.size, v.model, v.configuration), '')
  FROM products p
  LEFT JOIN categories c ON c.id = p.category_id
  WHERE v.product_id = p.id
    AND v.tenant_id = NEW.tenant_id
    AND CASE TG_TABLE_NAME
          WHEN 'products' THEN p.id = NEW.id
          WHEN 'suppliers' THEN p.supplier_id = NEW.id
          ELSE p.category_id = NEW.id OR c.parent_id = NEW.id
        END;
  RETURN NULL;
END
$$;

CREATE TRIGGER products_search
  AFTER UPDATE OF name, category_id, supplier_id ON products
  FOR EACH ROW
  WHEN (OLD.name IS DISTINCT FROM NEW.name
        OR OLD.category_id IS DISTINCT FROM NEW.category_id
        OR OLD.supplier_id IS DISTINCT FROM NEW.supplier_id)
  EXECUTE FUNCTION sf_refresh_search_trigger();

CREATE TRIGGER categories_search
  AFTER UPDATE OF name, parent_id ON categories
  FOR EACH ROW
  WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.parent_id IS DISTINCT FROM NEW.parent_id)
  EXECUTE FUNCTION sf_refresh_search_trigger();

CREATE TRIGGER suppliers_search
  AFTER UPDATE OF name ON suppliers
  FOR EACH ROW
  WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION sf_refresh_search_trigger();

-- ───────────── 2. Унікальність без урахування регістру ─────────────
CREATE UNIQUE INDEX product_variants_sku_ci_key ON product_variants (tenant_id, sf_normalize(sku));
CREATE UNIQUE INDEX categories_name_ci_key
  ON categories (tenant_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), sf_normalize(name));
CREATE UNIQUE INDEX suppliers_name_ci_key ON suppliers (tenant_id, sf_normalize(name));
CREATE UNIQUE INDEX warehouses_name_ci_key ON warehouses (tenant_id, sf_normalize(name));
-- Рівно один основний склад на організацію.
CREATE UNIQUE INDEX warehouses_one_default_key ON warehouses (tenant_id) WHERE is_default;
CREATE UNIQUE INDEX expense_categories_name_ci_key ON expense_categories (tenant_id, sf_normalize(name));

-- ───────────── 3. Незмінні журнали ─────────────
CREATE FUNCTION sf_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Таблиця % є незмінним журналом: помилки виправляються новими операціями', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;

CREATE TRIGGER stock_movements_immutable
  BEFORE UPDATE OR DELETE ON stock_movements FOR EACH ROW EXECUTE FUNCTION sf_forbid_mutation();
CREATE TRIGGER stock_movements_no_truncate
  BEFORE TRUNCATE ON stock_movements FOR EACH STATEMENT EXECUTE FUNCTION sf_forbid_mutation();
CREATE TRIGGER audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION sf_forbid_mutation();
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION sf_forbid_mutation();

-- ───────────── 4. Ланцюжок рухів ─────────────
-- Кожен рух починається рівно з того залишку, яким закінчився попередній.
CREATE FUNCTION sf_check_movement_chain() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  prev_quantity numeric := 0;
  prev_cost numeric := 0;
BEGIN
  SELECT m.quantity_after, m.cost_after INTO prev_quantity, prev_cost
  FROM stock_movements m
  WHERE m.tenant_id = NEW.tenant_id AND m.warehouse_id = NEW.warehouse_id AND m.variant_id = NEW.variant_id AND m.seq < NEW.seq
  ORDER BY m.seq DESC
  LIMIT 1;

  IF COALESCE(prev_quantity, 0) <> NEW.quantity_before OR COALESCE(prev_cost, 0) <> NEW.cost_before THEN
    RAISE EXCEPTION 'Розрив журналу залишків: очікувалося % / %, отримано % / %',
      COALESCE(prev_quantity, 0), COALESCE(prev_cost, 0), NEW.quantity_before, NEW.cost_before
      USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'stock_movements_chain';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER stock_movements_chain
  BEFORE INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION sf_check_movement_chain();

-- ───────────── 5. Від'ємні залишки ─────────────
-- Останній рубіж після перевірки в застосунку: у мінус можна піти лише з явного дозволу власника.
CREATE FUNCTION sf_guard_negative_stock() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.quantity < 0
     AND (TG_OP = 'INSERT' OR NEW.quantity < OLD.quantity)
     AND NOT COALESCE((SELECT s.allow_negative_stock FROM settings s WHERE s.tenant_id = NEW.tenant_id), false)
  THEN
    RAISE EXCEPTION 'Недостатній залишок товару на складі'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'stock_balances_non_negative';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER stock_balances_non_negative
  BEFORE INSERT OR UPDATE OF quantity ON stock_balances FOR EACH ROW EXECUTE FUNCTION sf_guard_negative_stock();

-- ───────────── 6. Перевірка узгодженості ─────────────
-- Порівнює кожен залишок із сумою рухів у журналі. Порожній результат означає повну узгодженість.
CREATE FUNCTION sf_stock_mismatches(p_tenant_id uuid)
RETURNS TABLE (
  warehouse_id uuid, variant_id uuid,
  balance_quantity numeric, journal_quantity numeric,
  balance_cost numeric, journal_cost numeric
)
LANGUAGE sql STABLE
AS $$
  WITH journal AS (
    SELECT m.warehouse_id, m.variant_id, SUM(m.quantity) AS quantity, SUM(m.total_cost) AS cost
    FROM stock_movements m
    WHERE m.tenant_id = p_tenant_id
    GROUP BY m.warehouse_id, m.variant_id
  ), balances AS (
    SELECT b.warehouse_id, b.variant_id, b.quantity, b.total_cost AS cost
    FROM stock_balances b
    WHERE b.tenant_id = p_tenant_id
  )
  SELECT warehouse_id, variant_id,
         COALESCE(b.quantity, 0), COALESCE(j.quantity, 0),
         COALESCE(b.cost, 0), COALESCE(j.cost, 0)
  FROM journal j
  FULL JOIN balances b USING (warehouse_id, variant_id)
  WHERE COALESCE(b.quantity, 0) <> COALESCE(j.quantity, 0) OR COALESCE(b.cost, 0) <> COALESCE(j.cost, 0)
$$;

-- ───────────── 7. Обмеження значень ─────────────
ALTER TABLE settings
  ADD CONSTRAINT settings_slow_moving_days_check CHECK (slow_moving_days BETWEEN 1 AND 3650);

ALTER TABLE exchange_rates
  ADD CONSTRAINT exchange_rates_rate_check CHECK (rate > 0);

ALTER TABLE categories
  ADD CONSTRAINT categories_not_own_parent CHECK (parent_id IS DISTINCT FROM id);

ALTER TABLE product_variants
  ADD CONSTRAINT product_variants_sku_check CHECK (btrim(sku) <> ''),
  ADD CONSTRAINT product_variants_barcode_check CHECK (barcode IS NULL OR btrim(barcode) <> ''),
  ADD CONSTRAINT product_variants_prices_check CHECK (COALESCE(purchase_price, 0) >= 0 AND sale_price >= 0),
  ADD CONSTRAINT product_variants_min_stock_check CHECK (min_stock >= 0),
  ADD CONSTRAINT product_variants_weight_check CHECK (weight_kg IS NULL OR weight_kg > 0);

ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_quantity_math CHECK (quantity_after = quantity_before + quantity),
  ADD CONSTRAINT stock_movements_cost_math CHECK (cost_after = cost_before + total_cost),
  ADD CONSTRAINT stock_movements_unit_cost_check CHECK (unit_cost >= 0),
  ADD CONSTRAINT stock_movements_direction_check CHECK (
    CASE type
      WHEN 'RECEIPT' THEN quantity > 0
      WHEN 'RETURN' THEN quantity > 0
      WHEN 'SALE' THEN quantity < 0
      WHEN 'WRITE_OFF' THEN quantity < 0
      WHEN 'TRANSFER' THEN quantity <> 0
      WHEN 'INVENTORY' THEN quantity <> 0
      ELSE true
    END);

ALTER TABLE cost_layers
  ADD CONSTRAINT cost_layers_check CHECK (quantity > 0 AND remaining >= 0 AND remaining <= quantity AND remaining_cost >= 0);

ALTER TABLE purchases
  ADD CONSTRAINT purchases_rate_check CHECK (exchange_rate > 0),
  ADD CONSTRAINT purchases_totals_check CHECK (subtotal >= 0 AND extra_total >= 0 AND total >= 0 AND total_base >= 0 AND received_base >= 0);

ALTER TABLE purchase_items
  ADD CONSTRAINT purchase_items_quantity_check CHECK (quantity > 0),
  ADD CONSTRAINT purchase_items_price_check CHECK (unit_price >= 0),
  ADD CONSTRAINT purchase_items_received_check CHECK (received_quantity >= 0 AND received_quantity <= quantity);

ALTER TABLE purchase_costs
  ADD CONSTRAINT purchase_costs_check CHECK (amount > 0 AND exchange_rate > 0 AND amount_base >= 0);

ALTER TABLE purchase_receipt_items
  ADD CONSTRAINT purchase_receipt_items_check CHECK (quantity > 0 AND unit_cost >= 0 AND total_cost >= 0);

ALTER TABLE sales
  ADD CONSTRAINT sales_totals_check CHECK (total >= 0 AND item_discount >= 0 AND cart_discount >= 0 AND subtotal - item_discount - cart_discount = total),
  ADD CONSTRAINT sales_returned_check CHECK (returned_total >= 0 AND returned_total <= total);

ALTER TABLE sale_items
  ADD CONSTRAINT sale_items_quantity_check CHECK (quantity > 0),
  ADD CONSTRAINT sale_items_total_check CHECK (
    unit_price >= 0 AND item_discount >= 0 AND cart_discount >= 0 AND total >= 0
    AND total = round(quantity * unit_price, 2) - item_discount - cart_discount),
  ADD CONSTRAINT sale_items_returned_check CHECK (
    returned_quantity >= 0 AND returned_quantity <= quantity AND returned_total >= 0 AND returned_total <= total);

ALTER TABLE returns
  ADD CONSTRAINT returns_totals_check CHECK (total >= 0 AND cost_total >= 0);

ALTER TABLE return_items
  ADD CONSTRAINT return_items_check CHECK (quantity > 0 AND total >= 0 AND cost_total >= 0),
  ADD CONSTRAINT return_items_restock_check CHECK (NOT restocked OR condition = 'RESALABLE');

ALTER TABLE payments
  ADD CONSTRAINT payments_amount_check CHECK (amount > 0 AND amount_base >= 0 AND exchange_rate > 0),
  ADD CONSTRAINT payments_direction_check CHECK ((kind IN ('SALE', 'PURCHASE_REFUND')) = (direction = 'IN')),
  ADD CONSTRAINT payments_reference_check CHECK (
    CASE kind
      WHEN 'SALE' THEN sale_id IS NOT NULL
      WHEN 'SALE_REFUND' THEN return_id IS NOT NULL
      WHEN 'PURCHASE' THEN purchase_id IS NOT NULL AND settled_amount IS NOT NULL
      WHEN 'PURCHASE_REFUND' THEN purchase_id IS NOT NULL AND settled_amount IS NOT NULL
      WHEN 'EXPENSE' THEN expense_id IS NOT NULL
    END);

ALTER TABLE expenses
  ADD CONSTRAINT expenses_amount_check CHECK (amount > 0 AND amount_base >= 0 AND exchange_rate > 0);

ALTER TABLE inventory_items
  ADD CONSTRAINT inventory_items_counted_check CHECK (counted_quantity IS NULL OR counted_quantity >= 0);

ALTER TABLE document_counters
  ADD CONSTRAINT document_counters_check CHECK (last_value > 0);

ALTER TABLE rate_limits
  ADD CONSTRAINT rate_limits_check CHECK (count > 0);
