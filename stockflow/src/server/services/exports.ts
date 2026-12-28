import "server-only";
import type { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { dec } from "@/lib/decimal";
import { margin, markup } from "@/lib/domain/finance";
import { IMPORT_FIELDS } from "@/lib/domain/product-import";
import { formatDayShort, formatMonth, localDate } from "@/lib/format";
import { MOVEMENT_LABELS, PURCHASE_STATUS_LABELS, SALE_STATUS_LABELS } from "@/lib/labels";
import { type Period, resolvePeriod } from "@/lib/period";
import { EXPORT_DATASETS, type ExportDataset, type exportQuerySchema } from "@/lib/schemas/exports";
import { UNIT_INFO, type Unit } from "@/lib/units";
import { audit } from "@/server/audit";
import { type RequestContext, assertCan, can } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { invalid } from "@/server/errors";
import { type Column, fileResponse, toCsv, toSheet, toXlsx } from "@/server/files/write";
import { inTurn } from "@/server/heavy";
import { categoryScope } from "@/server/repositories/catalog";
import { purchaseBalances } from "@/server/repositories/purchases";
import { categoryProfit, productProfit, profitReport, profitSeries } from "@/server/repositories/reports";
import writeExcelFile from "write-excel-file/node";

const MAX_ROWS = 50_000;

type Query = z.output<typeof exportQuerySchema>;
interface Table<T> {
  columns: Column<T>[];
  rows: T[];
}
interface Args {
  tx: Tx;
  ctx: RequestContext;
  period: Period;
  query: Query;
}
type Num = Prisma.Decimal;

const table = <T>(rows: T[], columns: (Column<T> | false)[]): Table<unknown> =>
  ({ rows, columns: columns.filter((c): c is Column<T> => c !== false) }) as Table<unknown>;
const label = (key: (typeof IMPORT_FIELDS)[number]["key"]): string =>
  IMPORT_FIELDS.find((field) => field.key === key)!.label;

const DATASETS: Record<ExportDataset, (args: Args) => Promise<Table<unknown>>> = {
  async products({ tx, ctx }) {
    type Row = {
      name: string;
      sku: string;
      barcode: string | null;
      category: string | null;
      subcategory: string | null;
      supplier: string | null;
      unit: Unit;
      color: string | null;
      size: string | null;
      model: string | null;
      configuration: string | null;
      purchase_price: Num | null;
      purchase_currency: string;
      sale_price: Num;
      sale_currency: string;
      quantity: Num;
      min_stock: Num;
      weight_kg: Num | null;
      storage_location: string | null;
      description: string | null;
      notes: string | null;
    };
    const rows = await tx.$queryRaw<Row[]>`
      SELECT p.name, v.sku, v.barcode, COALESCE(parent.name, c.name) AS category, CASE WHEN parent.id IS NULL THEN NULL ELSE c.name END AS subcategory, s.name AS supplier, p.unit::text AS unit,
        v.color, v.size, v.model, v.configuration, v.purchase_price, v.purchase_currency::text AS purchase_currency, v.sale_price, v.sale_currency::text AS sale_currency,
        COALESCE(b.quantity, 0) AS quantity, v.min_stock, v.weight_kg, v.storage_location, p.description, p.notes
      FROM product_variants v JOIN products p ON p.id = v.product_id
      LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN categories parent ON parent.id = c.parent_id LEFT JOIN suppliers s ON s.id = p.supplier_id
      LEFT JOIN (SELECT variant_id, SUM(quantity) AS quantity FROM stock_balances WHERE tenant_id = ${ctx.tenantId}::uuid GROUP BY variant_id) b ON b.variant_id = v.id
      WHERE v.tenant_id = ${ctx.tenantId}::uuid AND v.archived_at IS NULL AND p.archived_at IS NULL AND ${categoryScope(ctx, Prisma.sql`p.category_id`)}
      ORDER BY p.name COLLATE "uk-x-icu", p.id, v.sort_order, v.id LIMIT ${MAX_ROWS + 1}`;
    const costs = can(ctx, "costs.view");
    return table<Row>(rows, [
      { header: label("name"), width: 40, value: (r) => r.name },
      { header: label("sku"), value: (r) => r.sku },
      { header: label("barcode"), width: 18, value: (r) => r.barcode },
      { header: label("category"), width: 20, value: (r) => r.category },
      { header: label("subcategory"), width: 20, value: (r) => r.subcategory },
      can(ctx, "suppliers.view") && { header: label("supplier"), width: 22, value: (r) => r.supplier },
      { header: label("unit"), width: 10, value: (r) => UNIT_INFO[r.unit].short },
      { header: label("color"), value: (r) => r.color },
      { header: label("size"), value: (r) => r.size },
      { header: label("model"), value: (r) => r.model },
      { header: label("configuration"), value: (r) => r.configuration },
      costs && { header: label("purchasePrice"), type: "number", value: (r) => r.purchase_price },
      costs && {
        header: label("purchaseCurrency"),
        value: (r) => (r.purchase_price === null ? null : r.purchase_currency),
      },
      { header: label("salePrice"), type: "money", value: (r) => r.sale_price },
      { header: label("saleCurrency"), value: (r) => r.sale_currency },
      { header: label("quantity"), type: "number", value: (r) => r.quantity },
      { header: label("minStock"), type: "number", value: (r) => r.min_stock },
      { header: label("weightKg"), type: "number", value: (r) => r.weight_kg },
      { header: label("storageLocation"), value: (r) => r.storage_location },
      { header: label("description"), width: 30, value: (r) => r.description },
      { header: label("notes"), width: 30, value: (r) => r.notes },
    ]);
  },

  async stock({ tx, ctx, query }) {
    type Row = {
      warehouse: string;
      name: string;
      variant: string;
      sku: string;
      barcode: string | null;
      category: string | null;
      unit: Unit;
      quantity: Num;
      cost: Num;
      min_stock: Num;
      sale_price: Num;
      sale_currency: string;
    };
    const rows = await tx.$queryRaw<Row[]>`
      SELECT w.name AS warehouse, p.name, concat_ws(', ', v.color, v.size, v.model, v.configuration) AS variant, v.sku, v.barcode, c.name AS category, p.unit::text AS unit, b.quantity, b.total_cost AS cost,
        v.min_stock, v.sale_price, v.sale_currency::text AS sale_currency
      FROM stock_balances b JOIN warehouses w ON w.id = b.warehouse_id JOIN product_variants v ON v.id = b.variant_id JOIN products p ON p.id = v.product_id LEFT JOIN categories c ON c.id = p.category_id
      WHERE b.tenant_id = ${ctx.tenantId}::uuid AND b.quantity <> 0 AND ${query.warehouse ? Prisma.sql`b.warehouse_id = ${query.warehouse}::uuid` : Prisma.sql`true`}
        AND ${categoryScope(ctx, Prisma.sql`p.category_id`)}
      ORDER BY w.name, p.name COLLATE "uk-x-icu", v.sort_order, v.id LIMIT ${MAX_ROWS + 1}`;
    const costs = can(ctx, "costs.view");
    return table<Row>(rows, [
      { header: "Склад", width: 20, value: (r) => r.warehouse },
      { header: "Назва", width: 40, value: (r) => r.name },
      { header: "Варіант", width: 20, value: (r) => r.variant },
      { header: "Артикул", value: (r) => r.sku },
      { header: "Штрихкод", width: 18, value: (r) => r.barcode },
      { header: "Категорія", width: 20, value: (r) => r.category },
      { header: "Одиниця", width: 10, value: (r) => UNIT_INFO[r.unit].short },
      { header: "Кількість", type: "number", value: (r) => r.quantity },
      { header: "Мінімальний залишок", type: "number", value: (r) => r.min_stock },
      costs && { header: "Собівартість одиниці, UAH", type: "money", value: (r) => dec(r.cost).div(dec(r.quantity)) },
      costs && { header: "Вартість залишку, UAH", type: "money", value: (r) => r.cost },
      { header: "Ціна продажу", type: "money", value: (r) => r.sale_price },
      { header: "Валюта продажу", value: (r) => r.sale_currency },
    ]);
  },

  async movements({ tx, ctx, period, query }) {
    type Row = {
      occurred_at: Date;
      type: keyof typeof MOVEMENT_LABELS;
      warehouse: string;
      name: string;
      variant: string;
      sku: string;
      unit: Unit;
      quantity: Num;
      quantity_before: Num;
      quantity_after: Num;
      total_cost: Num;
      reason: string | null;
      user_name: string | null;
      id: string;
    };
    const rows = await tx.$queryRaw<Row[]>`
      SELECT m.occurred_at, m.type::text AS type, w.name AS warehouse, p.name, concat_ws(', ', v.color, v.size, v.model, v.configuration) AS variant, v.sku, p.unit::text AS unit, m.quantity, m.quantity_before, m.quantity_after,
        m.total_cost, m.reason, u.name AS user_name, m.id
      FROM stock_movements m JOIN warehouses w ON w.id = m.warehouse_id JOIN product_variants v ON v.id = m.variant_id JOIN products p ON p.id = v.product_id LEFT JOIN users u ON u.id = m.user_id
      WHERE m.tenant_id = ${ctx.tenantId}::uuid AND m.occurred_at >= ${period.start} AND m.occurred_at < ${period.end}
        AND ${query.warehouse ? Prisma.sql`m.warehouse_id = ${query.warehouse}::uuid` : Prisma.sql`true`} AND ${categoryScope(ctx, Prisma.sql`p.category_id`)}
      ORDER BY m.seq LIMIT ${MAX_ROWS + 1}`;
    return table<Row>(rows, [
      { header: "Дата і час", type: "datetime", width: 24, value: (r) => r.occurred_at },
      { header: "Операція", value: (r) => MOVEMENT_LABELS[r.type] },
      { header: "Склад", width: 20, value: (r) => r.warehouse },
      { header: "Назва", width: 40, value: (r) => r.name },
      { header: "Варіант", width: 20, value: (r) => r.variant },
      { header: "Артикул", value: (r) => r.sku },
      { header: "Одиниця", width: 10, value: (r) => UNIT_INFO[r.unit].short },
      { header: "Кількість", type: "number", value: (r) => r.quantity },
      { header: "Залишок до", type: "number", value: (r) => r.quantity_before },
      { header: "Залишок після", type: "number", value: (r) => r.quantity_after },
      can(ctx, "costs.view") && { header: "Вартість, UAH", type: "money", value: (r) => r.total_cost },
      { header: "Причина", width: 30, value: (r) => r.reason },
      { header: "Користувач", width: 20, value: (r) => r.user_name },
      { header: "ID операції", width: 38, value: (r) => r.id },
    ]);
  },

  async sales({ tx, ctx, period }) {
    type Row = {
      number: string;
      sold_at: Date;
      status: keyof typeof SALE_STATUS_LABELS;
      user_name: string;
      warehouse: string;
      product_name: string;
      variant_name: string;
      sku: string;
      unit: Unit;
      quantity: Num;
      unit_price: Num;
      discount: Num;
      total: Num;
      cost_total: Num;
      returned_quantity: Num;
      returned_total: Num;
      returned_cost: Num;
      cash: Num;
      cashless: Num;
      exchange: Num;
      comment: string | null;
      first: boolean;
    };
    const rows = await tx.$queryRaw<Row[]>`
      SELECT s.number, s.sold_at, s.status::text AS status, u.name AS user_name, w.name AS warehouse, i.product_name, i.variant_name, i.sku, i.unit::text AS unit, i.quantity, i.unit_price,
        i.item_discount + i.cart_discount AS discount, i.total, i.cost_total, i.returned_quantity, i.returned_total, i.returned_cost, pay.cash, pay.cashless, pay.exchange, s.comment,
        ROW_NUMBER() OVER (PARTITION BY s.id ORDER BY i.sort_order) = 1 AS first
      FROM sales s JOIN sale_items i ON i.tenant_id = s.tenant_id AND i.sale_id = s.id JOIN users u ON u.id = s.created_by JOIN warehouses w ON w.id = s.warehouse_id
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(amount) FILTER (WHERE method = 'CASH'), 0) AS cash, COALESCE(SUM(amount) FILTER (WHERE method = 'CASHLESS'), 0) AS cashless, COALESCE(SUM(amount) FILTER (WHERE method = 'EXCHANGE'), 0) AS exchange
        FROM payments p WHERE p.tenant_id = s.tenant_id AND p.sale_id = s.id AND p.kind = 'SALE' AND p.voided_at IS NULL
      ) pay ON true
      WHERE s.tenant_id = ${ctx.tenantId}::uuid AND s.sold_at >= ${period.start} AND s.sold_at < ${period.end}
      ORDER BY s.sold_at, s.id, i.sort_order LIMIT ${MAX_ROWS + 1}`;
    const costs = can(ctx, "costs.view");
    return table<Row>(rows, [
      { header: "Чек", value: (r) => r.number },
      { header: "Дата і час", type: "datetime", width: 24, value: (r) => r.sold_at },
      { header: "Статус", width: 20, value: (r) => SALE_STATUS_LABELS[r.status] },
      { header: "Продавець", width: 20, value: (r) => r.user_name },
      { header: "Склад", width: 20, value: (r) => r.warehouse },
      { header: "Товар", width: 40, value: (r) => r.product_name },
      { header: "Варіант", width: 20, value: (r) => r.variant_name },
      { header: "Артикул", value: (r) => r.sku },
      { header: "Одиниця", width: 10, value: (r) => UNIT_INFO[r.unit].short },
      { header: "Кількість", type: "number", value: (r) => r.quantity },
      { header: "Ціна, UAH", type: "money", value: (r) => r.unit_price },
      { header: "Знижка, UAH", type: "money", value: (r) => r.discount },
      { header: "Сума, UAH", type: "money", value: (r) => r.total },
      costs && { header: "Собівартість, UAH", type: "money", value: (r) => r.cost_total },
      { header: "Повернено, кількість", type: "number", value: (r) => r.returned_quantity },
      { header: "Повернено, UAH", type: "money", value: (r) => r.returned_total },
      costs && {
        header: "Прибуток, UAH",
        type: "money",
        value: (r) =>
          dec(r.total)
            .minus(dec(r.returned_total))
            .minus(dec(r.cost_total).minus(dec(r.returned_cost))),
      },
      // Оплата належить чеку, а не товару: повторена в кожному рядку, вона зіпсувала б суму стовпця.
      { header: "Готівка за чек, UAH", type: "money", value: (r) => (r.first ? r.cash : null) },
      { header: "Безготівка за чек, UAH", type: "money", value: (r) => (r.first ? r.cashless : null) },
      { header: "Залік обміну за чек, UAH", type: "money", value: (r) => (r.first ? r.exchange : null) },
      { header: "Коментар", width: 30, value: (r) => r.comment },
    ]);
  },

  async purchases({ tx, ctx, period }) {
    type Row = {
      number: string;
      order_date: Date;
      status: keyof typeof PURCHASE_STATUS_LABELS;
      supplier: string;
      warehouse: string;
      currency: string;
      exchange_rate: Num;
      name: string;
      variant: string;
      sku: string;
      quantity: Num;
      received_quantity: Num;
      unit_price: Num;
      line_total: Num;
      landed: Num;
      received_base: Num;
      first: boolean;
      extra_total: Num;
      total_base: Num;
      paid: Num;
      outstanding: Num;
    };
    const rows = await tx.$queryRaw<Row[]>`
      WITH balances AS (${purchaseBalances(ctx.tenantId)})
      SELECT d.number, d.order_date, d.status::text AS status, s.name AS supplier, w.name AS warehouse, d.currency::text AS currency, d.exchange_rate, p.name, concat_ws(', ', v.color, v.size, v.model, v.configuration) AS variant,
        v.sku, i.quantity, i.received_quantity, i.unit_price, i.line_total, i.landed_unit_cost AS landed, i.received_cost AS received_base,
        ROW_NUMBER() OVER (PARTITION BY d.id ORDER BY i.sort_order, i.id) = 1 AS first, d.extra_total, d.total_base, b.paid, b.outstanding
      FROM purchases d JOIN purchase_items i ON i.tenant_id = d.tenant_id AND i.purchase_id = d.id JOIN suppliers s ON s.id = d.supplier_id JOIN warehouses w ON w.id = d.warehouse_id
      JOIN product_variants v ON v.id = i.variant_id JOIN products p ON p.id = v.product_id LEFT JOIN balances b ON b.id = d.id
      WHERE d.tenant_id = ${ctx.tenantId}::uuid AND d.order_date BETWEEN ${period.from}::date AND ${period.to}::date
      ORDER BY d.order_date, d.number, i.sort_order, i.id LIMIT ${MAX_ROWS + 1}`;
    return table<Row>(rows, [
      { header: "Закупівля", value: (r) => r.number },
      { header: "Дата", type: "date", value: (r) => r.order_date },
      { header: "Статус", width: 20, value: (r) => PURCHASE_STATUS_LABELS[r.status] },
      { header: "Постачальник", width: 24, value: (r) => r.supplier },
      { header: "Склад", width: 20, value: (r) => r.warehouse },
      { header: "Товар", width: 40, value: (r) => r.name },
      { header: "Варіант", width: 20, value: (r) => r.variant },
      { header: "Артикул", value: (r) => r.sku },
      { header: "Замовлено", type: "number", value: (r) => r.quantity },
      { header: "Отримано", type: "number", value: (r) => r.received_quantity },
      { header: "Ціна", type: "number", value: (r) => r.unit_price },
      { header: "Сума", type: "money", value: (r) => r.line_total },
      { header: "Валюта", width: 8, value: (r) => r.currency },
      { header: "Курс", type: "number", value: (r) => r.exchange_rate },
      { header: "Собівартість одиниці, UAH", type: "money", value: (r) => r.landed },
      { header: "Оприбутковано, UAH", type: "money", value: (r) => r.received_base },
      {
        header: "Додаткові витрати, у валюті закупівлі",
        type: "money",
        value: (r) => (r.first ? r.extra_total : null),
      },
      { header: "Вартість закупівлі, UAH", type: "money", value: (r) => (r.first ? r.total_base : null) },
      { header: "Оплачено, у валюті закупівлі", type: "money", value: (r) => (r.first ? r.paid : null) },
      {
        header: "Залишилося сплатити, у валюті закупівлі",
        type: "money",
        value: (r) => (r.first ? r.outstanding : null),
      },
    ]);
  },

  async expenses({ tx, ctx, period }) {
    type Row = {
      expense_date: Date;
      category: string;
      is_operating: boolean;
      description: string | null;
      supplier: string | null;
      amount: Num;
      currency: string;
      exchange_rate: Num;
      amount_base: Num;
      paid_at: Date | null;
      user_name: string;
    };
    const rows = await tx.$queryRaw<Row[]>`
      SELECT e.expense_date, c.name AS category, c.is_operating, e.description, s.name AS supplier, e.amount, e.currency::text AS currency, e.exchange_rate, e.amount_base, pay.paid_at, u.name AS user_name
      FROM expenses e JOIN expense_categories c ON c.id = e.category_id LEFT JOIN suppliers s ON s.id = e.supplier_id JOIN users u ON u.id = e.created_by
      LEFT JOIN LATERAL (SELECT MAX(p.paid_at) AS paid_at FROM payments p WHERE p.tenant_id = e.tenant_id AND p.expense_id = e.id AND p.voided_at IS NULL) pay ON true
      WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL AND e.expense_date BETWEEN ${period.from}::date AND ${period.to}::date
      ORDER BY e.expense_date, e.id LIMIT ${MAX_ROWS + 1}`;
    return table<Row>(rows, [
      { header: "Дата", type: "date", value: (r) => r.expense_date },
      { header: "Категорія", width: 20, value: (r) => r.category },
      { header: "Операційна", width: 12, value: (r) => (r.is_operating ? "так" : "ні") },
      { header: "Опис", width: 40, value: (r) => r.description },
      { header: "Постачальник", width: 24, value: (r) => r.supplier },
      { header: "Сума", type: "money", value: (r) => r.amount },
      { header: "Валюта", width: 8, value: (r) => r.currency },
      { header: "Курс", type: "number", value: (r) => r.exchange_rate },
      { header: "Сума, UAH", type: "money", value: (r) => r.amount_base },
      { header: "Оплачено", type: "date", value: (r) => r.paid_at },
      { header: "Додав", width: 20, value: (r) => r.user_name },
    ]);
  },

  async "report-profit"({ tx, ctx, period }) {
    const series = await profitSeries(tx, ctx, period);
    const total = await profitReport(tx, ctx, period);
    const rows = [
      ...series.map((point) => ({
        ...point,
        name:
          point.bucket.length === 7
            ? formatMonth(point.bucket)
            : point.bucket.length === 13
              ? `${point.bucket.slice(11)}:00`
              : `${formatDayShort(point.bucket)} ${point.bucket.slice(0, 4)}`,
      })),
      {
        name: "Разом",
        bucket: "",
        revenue: total.revenue,
        grossProfit: total.grossProfit,
        netProfit: total.netProfit,
        sales: total.salesCount,
      },
    ];
    return table(rows, [
      { header: "Період", width: 20, value: (r) => r.name },
      { header: "Чеків", type: "number", value: (r) => r.sales },
      { header: "Виручка, UAH", type: "money", width: 18, value: (r) => r.revenue },
      { header: "Собівартість, UAH", type: "money", width: 18, value: (r) => dec(r.revenue).minus(dec(r.grossProfit)) },
      { header: "Валовий прибуток, UAH", type: "money", width: 22, value: (r) => r.grossProfit },
      {
        header: "Витрати та втрати, UAH",
        type: "money",
        width: 22,
        value: (r) => dec(r.grossProfit).minus(dec(r.netProfit)),
      },
      { header: "Чистий операційний прибуток, UAH", type: "money", width: 30, value: (r) => r.netProfit },
      {
        header: "Маржинальність, %",
        type: "number",
        width: 18,
        value: (r) => margin(r.revenue, dec(r.revenue).minus(dec(r.grossProfit))),
      },
    ]);
  },

  async "report-products"({ tx, ctx, period }) {
    const { items } = await productProfit(tx, ctx, period, { sort: "profit", limit: MAX_ROWS + 1 });
    return table(items, [
      { header: "Товар", width: 40, value: (r) => r.name },
      { header: "Категорія", width: 20, value: (r) => r.category_name },
      { header: "Продано", type: "number", value: (r) => r.quantity },
      { header: "Одиниця", width: 10, value: (r) => UNIT_INFO[r.unit].short },
      { header: "Виручка, UAH", type: "money", width: 18, value: (r) => r.revenue },
      { header: "Собівартість, UAH", type: "money", width: 18, value: (r) => r.cost },
      { header: "Прибуток, UAH", type: "money", width: 18, value: (r) => r.profit },
      { header: "Маржинальність, %", type: "number", width: 18, value: (r) => r.margin },
      { header: "Націнка, %", type: "number", value: (r) => r.markup },
    ]);
  },

  async "report-categories"({ tx, ctx, period }) {
    return table(await categoryProfit(tx, ctx, period), [
      { header: "Категорія", width: 30, value: (r) => r.name },
      { header: "Продано одиниць", type: "number", value: (r) => r.quantity },
      { header: "Виручка, UAH", type: "money", width: 18, value: (r) => r.revenue },
      { header: "Собівартість, UAH", type: "money", width: 18, value: (r) => r.cost },
      { header: "Прибуток, UAH", type: "money", width: 18, value: (r) => r.profit },
      { header: "Маржинальність, %", type: "number", width: 18, value: (r) => margin(r.revenue, r.cost) },
      { header: "Націнка, %", type: "number", value: (r) => markup(r.revenue, r.cost) },
    ]);
  },
};

export async function exportDataset(ctx: RequestContext, key: ExportDataset, query: Query): Promise<Response> {
  const dataset = EXPORT_DATASETS.find((item) => item.key === key)!;
  assertCan(ctx, "data.export", ...dataset.permissions);
  const { timezone } = ctx.settings;
  const period = resolvePeriod(query, timezone);
  const file = await inTurn(async () => {
    // Рядки з бази лишаються всередині транзакції: поки пишеться файл, їхня пам'ять уже вільна.
    const content = await withTenant(
      ctx.tenantId,
      async (tx) => {
        const { columns, rows } = await DATASETS[key]({ tx, ctx, period, query });
        if (rows.length > MAX_ROWS)
          throw invalid(`У вибірці понад ${MAX_ROWS.toLocaleString("uk-UA")} рядків. Оберіть коротший період.`);
        await audit(tx, ctx, {
          action: "data.export",
          entityType: "export",
          summary: `Експорт «${dataset.name}» (${query.format.toUpperCase()}), рядків: ${rows.length}`,
        });
        return query.format === "csv" ? toCsv(columns, rows, timezone) : toSheet(columns, rows, timezone, dataset.name);
      },
      { timeout: 60_000 },
    );
    return "rows" in content ? toXlsx(content) : content;
  });
  const name = dataset.period
    ? `${dataset.name} ${period.from === period.to ? period.from : `${period.from} ${period.to}`}`
    : `${dataset.name} ${localDate(new Date(), timezone)}`;
  return fileResponse(file, name, query.format);
}

/** Порожній файл із правильними заголовками та поясненнями до кожного стовпця. */
export async function importTemplate(ctx: RequestContext): Promise<Response> {
  assertCan(ctx, "data.import");
  const fields = IMPORT_FIELDS.filter(
    (field) => can(ctx, "costs.view") || (field.key !== "purchasePrice" && field.key !== "purchaseCurrency"),
  );
  const bold = (value: string) => ({ value, fontWeight: "bold" as const });
  const file = await writeExcelFile([
    {
      sheet: "Товари",
      data: [fields.map((field) => bold(field.label))],
      columns: fields.map((field) => ({ width: Math.max(14, field.label.length + 4) })),
      stickyRowsCount: 1,
    },
    {
      sheet: "Пояснення",
      data: [[bold("Стовпець"), bold("Що вказати")], ...fields.map((field) => [field.label, field.hint])],
      columns: [{ width: 24 }, { width: 90 }],
    },
  ]).toBuffer();
  return fileResponse(file, "Шаблон імпорту товарів", "xlsx");
}
