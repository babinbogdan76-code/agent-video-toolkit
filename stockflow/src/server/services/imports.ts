import "server-only";
import { type Prisma } from "@/generated/prisma/client";
import { dec, roundCost } from "@/lib/decimal";
import { type Currency, type RateTable, rateOf } from "@/lib/domain/currency";
import {
  IMPORT_FIELDS,
  type ImportField,
  type ImportMapping,
  type ImportRow,
  hasAttributes,
  markFileDuplicates,
  parseRows,
  suggestMapping,
  variantKey,
} from "@/lib/domain/product-import";
import { variantLabel } from "@/lib/format";
import { newId } from "@/lib/id";
import type { ImportCommitInput, ImportRowFilter } from "@/lib/schemas/imports";
import { normalizeSearch } from "@/lib/search";
import { UNIT_INFO, type Unit } from "@/lib/units";
import { json } from "@/server/api/json";
import { audit } from "@/server/audit";
import { type RequestContext, assertCan, can } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { conflict, invalid, notFound } from "@/server/errors";
import { parseTable } from "@/server/files/parse";
import { once } from "@/server/idempotency";
import { assignSkus } from "@/server/services/products";
import { loadRates } from "@/server/services/rates";
import { type StockLine, applyStock, assertWarehouse } from "@/server/services/stock";

const CHUNK = 500;
const PAGE_SIZE = 50;
const COST_FIELDS: readonly ImportField[] = ["purchasePrice", "purchaseCurrency"];

const chunks = <T>(items: readonly T[], size = CHUNK): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** Поля, доступні користувачеві: закупівельні ціни може завантажити лише той, хто має право їх бачити. */
const allowedFields = (ctx: RequestContext) =>
  IMPORT_FIELDS.filter((field) => can(ctx, "costs.view") || !COST_FIELDS.includes(field.key));

const allowedMapping = (ctx: RequestContext, mapping: ImportMapping): ImportMapping => {
  const keys = new Set(allowedFields(ctx).map((field) => field.key));
  return Object.fromEntries(Object.entries(mapping).filter(([key]) => keys.has(key as ImportField)));
};

export async function uploadImport(ctx: RequestContext, file: Uint8Array, fileName: string) {
  assertCan(ctx, "data.import");
  const table = await parseTable(file);
  const mapping = allowedMapping(ctx, suggestMapping(table.columns));
  const job = await withTenant(
    ctx.tenantId,
    (tx) =>
      tx.importJob.create({
        data: {
          tenantId: ctx.tenantId,
          fileName: fileName.slice(0, 200),
          columns: table.columns,
          rows: table.rows,
          rowsTotal: table.rows.length,
          mapping,
          createdById: ctx.userId,
        },
        select: { id: true },
      }),
    { timeout: 30_000 },
  );
  return {
    id: job.id,
    fileName,
    columns: table.columns,
    sample: table.rows.slice(0, 3),
    rowsTotal: table.rows.length,
    mapping,
    fields: allowedFields(ctx).map(({ key, label, hint }) => ({ key, label, hint })),
  };
}
export type ImportUpload = Awaited<ReturnType<typeof uploadImport>>;

interface Candidate {
  id: string;
  product_id: string;
  sku: string;
  barcode: string | null;
  color: string | null;
  size: string | null;
  model: string | null;
  configuration: string | null;
  purchase_price: Prisma.Decimal | null;
  purchase_currency: Currency;
  sale_price: Prisma.Decimal;
  sale_currency: Currency;
  min_stock: Prisma.Decimal;
  weight_kg: Prisma.Decimal | null;
  storage_location: string | null;
  archived: boolean;
  name: string;
  unit: Unit;
  description: string | null;
  notes: string | null;
  category_id: string | null;
  category_name: string | null;
  parent_name: string | null;
  supplier_name: string | null;
  has_movements: boolean;
}

export interface ImportChange {
  field: ImportField;
  before: string | null;
  after: string;
}

interface PlannedRow extends ImportRow {
  action: "create" | "variant" | "update" | "same" | "error";
  /** Наявний товар, якого стосується рядок. */
  match: Candidate | null;
  /** true: рядок описує вже наявний варіант. false: у файлі новий товар або новий варіант наявного товару. */
  exact: boolean;
  changes: ImportChange[];
  info: string[];
}

interface Plan {
  rows: PlannedRow[];
  rates: RateTable;
  counts: {
    created: number;
    variants: number;
    updated: number;
    same: number;
    errors: number;
    quantity: number;
    withoutPrice: number;
    categories: string[];
    suppliers: string[];
  };
}

async function loadCandidates(tx: Tx, ctx: RequestContext, rows: ImportRow[]): Promise<Candidate[]> {
  const unique = (values: (string | null)[]): string[] => [
    ...new Set(values.filter((value): value is string => Boolean(value))),
  ];
  return tx.$queryRaw<Candidate[]>`
    SELECT v.id, v.product_id, v.sku, v.barcode, v.color, v.size, v.model, v.configuration, v.purchase_price, v.purchase_currency::text AS purchase_currency,
      v.sale_price, v.sale_currency::text AS sale_currency, v.min_stock, v.weight_kg, v.storage_location, (v.archived_at IS NOT NULL OR p.archived_at IS NOT NULL) AS archived,
      p.name, p.unit::text AS unit, p.description, p.notes, p.category_id, c.name AS category_name, parent.name AS parent_name, s.name AS supplier_name,
      EXISTS (SELECT 1 FROM stock_movements m WHERE m.tenant_id = v.tenant_id AND m.variant_id = v.id) AS has_movements
    FROM product_variants v JOIN products p ON p.id = v.product_id
    LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN categories parent ON parent.id = c.parent_id LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE v.tenant_id = ${ctx.tenantId}::uuid AND (
      sf_normalize(v.sku) = ANY(${unique(rows.map((row) => row.sku && normalizeSearch(row.sku)))}::text[])
      OR v.barcode = ANY(${unique(rows.map((row) => row.barcode))}::text[])
      OR sf_normalize(p.name) = ANY(${unique(rows.map((row) => normalizeSearch(row.name)))}::text[])
    )
    ORDER BY v.created_at, v.id`;
}

const productFields = ["name", "category", "supplier", "unit", "description", "notes"] as const;

const categoryPath = (row: Pick<ImportRow, "category" | "subcategory">): string | null =>
  row.category ? [row.category, row.subcategory].filter(Boolean).join(" / ") : null;
const productValue = (row: ImportRow, field: (typeof productFields)[number]): string | null =>
  field === "category" ? categoryPath(row) : row[field] || null;
const labelOf = (field: ImportField): string => IMPORT_FIELDS.find((item) => item.key === field)!.label;

/**
 * Порівнює файл із каталогом і вирішує долю кожного рядка. Перегляд і саме завантаження користуються цією
 * функцією, тому користувач підтверджує точно те, що буде виконано.
 */
async function analyze(tx: Tx, ctx: RequestContext, rawRows: string[][], mapping: ImportMapping): Promise<Plan> {
  const parsed = parseRows(rawRows, mapping);
  markFileDuplicates(parsed);
  const candidates = await loadCandidates(tx, ctx, parsed);
  const rates = await loadRates(tx, ctx);
  const showCosts = can(ctx, "costs.view");
  const bySku = new Map(candidates.map((item) => [normalizeSearch(item.sku), item]));
  const byBarcode = new Map(candidates.filter((item) => item.barcode).map((item) => [item.barcode!, item]));
  const byName = new Map<string, Candidate[]>();
  for (const item of candidates)
    if (!item.archived)
      byName.set(normalizeSearch(item.name), [...(byName.get(normalizeSearch(item.name)) ?? []), item]);

  const categories = new Set(
    (await tx.category.findMany({ select: { name: true, parent: { select: { name: true } } } })).map((c) =>
      normalizeSearch(c.parent ? `${c.parent.name} / ${c.name}` : c.name),
    ),
  );
  const suppliers = new Set(
    (await tx.supplier.findMany({ select: { name: true } })).map((s) => normalizeSearch(s.name)),
  );
  const newCategories = new Map<string, string>();
  const newSuppliers = new Map<string, string>();

  const rows = parsed.map((row): PlannedRow => {
    const sku = row.sku ? bySku.get(normalizeSearch(row.sku)) : undefined;
    const barcode = row.barcode ? byBarcode.get(row.barcode) : undefined;
    const siblings = byName.get(normalizeSearch(row.name)) ?? [];
    const named = siblings.find((item) => variantKey(item) === variantKey(row));
    const match = sku ?? barcode ?? named ?? null;
    if (sku && barcode && sku.id !== barcode.id)
      row.errors.push(`Артикул належить товару «${sku.name}», а штрихкод товару «${barcode.name}»`);
    if (match?.archived) row.errors.push(`Товар «${match.name}» в архіві. Спочатку відновіть його`);
    if (!match && siblings.length > 0) {
      if (!hasAttributes(row))
        row.errors.push("Товар із такою назвою має варіанти. Вкажіть колір, розмір, модель, комплектацію або артикул");
      else if (siblings.some((item) => !hasAttributes(item)))
        row.errors.push(
          "Товар із такою назвою вже є і не має варіантів. Вкажіть його артикул або опишіть варіант у картці",
        );
    }
    return {
      ...row,
      action: "error",
      match: match ?? (row.name ? (siblings[0] ?? null) : null),
      exact: match !== null,
      changes: [],
      info: [],
    };
  });

  // Рядки одного товару мають однаково описувати сам товар: інакше незрозуміло, яке значення правильне.
  const groups = new Map<string, PlannedRow[]>();
  for (const row of rows) {
    const key = row.match ? row.match.product_id : normalizeSearch(row.name);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) {
    if (group.length > 1 && !group[0]!.match) {
      for (const row of group)
        if (!hasAttributes(row))
          row.errors.push(
            "Кілька рядків мають цю назву. Вкажіть, чим відрізняється варіант: колір, розмір, модель або комплектація",
          );
    }
    for (const field of productFields) {
      const first = group.find((row) => productValue(row, field) !== null);
      if (!first) continue;
      for (const row of group) {
        const value = productValue(row, field);
        if (value !== null && normalizeSearch(value) !== normalizeSearch(productValue(first, field)!)) {
          row.errors.push(`${labelOf(field)} відрізняється від рядка ${first.line} для того самого товару`);
        }
      }
    }
  }

  for (const row of rows) {
    const { match, exact } = row;
    const unit = row.unit ?? match?.unit ?? "PCS";
    if (!exact && row.quantity && !UNIT_INFO[unit].fractional && !dec(row.quantity).isInteger())
      row.errors.push(`Кількість: ${UNIT_INFO[unit].short} обліковується цілими одиницями`);
    const currency = row.purchaseCurrency ?? "UAH";
    if (
      !exact &&
      showCosts &&
      row.quantity &&
      row.purchasePrice &&
      currency !== ctx.settings.baseCurrency &&
      !dec(rates[currency]).greaterThan(0)
    ) {
      row.errors.push(`Не вказано курс ${currency}. Додайте його в налаштуваннях`);
    }
    if (row.supplier && !suppliers.has(normalizeSearch(row.supplier)) && !can(ctx, "suppliers.manage"))
      row.errors.push(`Постачальника «${row.supplier}» немає, а створювати постачальників вам не дозволено`);
    if (match && row.unit && row.unit !== match.unit && match.has_movements)
      row.errors.push("Одиницю виміру не можна змінити: за товаром уже є операції");
    row.changes = match ? changesFor(row, match, showCosts, exact) : [];
    if (!exact && row.salePrice === null)
      row.info.push("Ціни продажу немає: товар матиме ціну 0, вкажіть її до першого продажу");
    if (exact && row.quantity) row.info.push("Кількість не зміниться: для цього є коригування та інвентаризація");
    row.action =
      row.errors.length > 0
        ? "error"
        : !match
          ? "create"
          : !exact
            ? "variant"
            : row.changes.length > 0
              ? "update"
              : "same";
    if (row.action === "error" || row.action === "same") continue;
    if (row.category && !categories.has(normalizeSearch(categoryPath(row)!)))
      newCategories.set(normalizeSearch(categoryPath(row)!), categoryPath(row)!);
    if (row.supplier && !suppliers.has(normalizeSearch(row.supplier)))
      newSuppliers.set(normalizeSearch(row.supplier), row.supplier);
  }

  const created = new Set(rows.filter((row) => row.action === "create").map((row) => normalizeSearch(row.name)));
  return {
    rows,
    rates,
    counts: {
      created: created.size,
      variants: rows.filter((row) => row.action === "create" || row.action === "variant").length,
      updated: rows.filter((row) => row.action === "update").length,
      same: rows.filter((row) => row.action === "same").length,
      errors: rows.filter((row) => row.action === "error").length,
      quantity: rows.filter((row) => (row.action === "create" || row.action === "variant") && row.quantity).length,
      withoutPrice: rows.filter(
        (row) => (row.action === "create" || row.action === "variant") && row.salePrice === null,
      ).length,
      categories: [...newCategories.values()],
      suppliers: [...newSuppliers.values()],
    },
  };
}

/** Що саме зміниться в наявному товарі. Порожня клітинка нічого не стирає. */
function changesFor(row: ImportRow, current: Candidate, showCosts: boolean, includeVariant: boolean): ImportChange[] {
  const changes: ImportChange[] = [];
  const compare = (field: ImportField, before: string | null, after: string | null, numeric = false): void => {
    if (after === null) return;
    if (numeric ? before !== null && dec(before).equals(dec(after)) : before === after) return;
    changes.push({ field, before, after });
  };
  const text = (value: Prisma.Decimal | null): string | null => (value === null ? null : dec(value).toFixed());
  compare("name", current.name, row.name || null);
  const path = current.category_name ? [current.parent_name, current.category_name].filter(Boolean).join(" / ") : null;
  const nextPath = categoryPath(row);
  if (nextPath && normalizeSearch(nextPath) !== normalizeSearch(path ?? ""))
    changes.push({ field: "category", before: path, after: nextPath });
  if (row.supplier && normalizeSearch(row.supplier) !== normalizeSearch(current.supplier_name ?? ""))
    changes.push({ field: "supplier", before: current.supplier_name, after: row.supplier });
  compare("unit", current.unit, row.unit);
  compare("description", current.description, row.description);
  compare("notes", current.notes, row.notes);
  if (!includeVariant) return changes;
  compare("sku", current.sku, row.sku);
  compare("barcode", current.barcode, row.barcode);
  for (const field of ["color", "size", "model", "configuration"] as const) compare(field, current[field], row[field]);
  if (showCosts) {
    compare("purchasePrice", text(current.purchase_price), row.purchasePrice, true);
    if (row.purchasePrice !== null || current.purchase_price !== null)
      compare("purchaseCurrency", current.purchase_currency, row.purchaseCurrency);
  }
  compare("salePrice", text(current.sale_price), row.salePrice, true);
  compare("saleCurrency", current.sale_currency, row.saleCurrency);
  compare("minStock", text(current.min_stock), row.minStock, true);
  compare("weightKg", text(current.weight_kg), row.weightKg, true);
  compare("storageLocation", current.storage_location, row.storageLocation);
  return changes;
}

async function findJob(tx: Tx, ctx: RequestContext, id: string) {
  // Завантажений файл бачить лише той, хто його завантажив: у ньому можуть бути закупівельні ціни.
  const job = await tx.importJob.findFirst({ where: { id, createdById: ctx.userId } });
  if (!job) throw notFound("Завантажений файл");
  if (job.status === "COMPLETED") throw conflict("Цей файл уже завантажено до каталогу.");
  return job;
}

export async function previewImport(
  ctx: RequestContext,
  id: string,
  input: { mapping: ImportMapping; filter: ImportRowFilter; page: number },
) {
  assertCan(ctx, "data.import");
  return withTenant(
    ctx.tenantId,
    async (tx) => {
      const job = await findJob(tx, ctx, id);
      const mapping = allowedMapping(ctx, input.mapping);
      const width = (job.columns as string[]).length;
      if (Object.values(mapping).some((column) => column >= width))
        throw invalid("Стовпця з таким номером немає у файлі.");
      const plan = await analyze(tx, ctx, job.rows as string[][], mapping);
      await tx.importJob.update({ where: { id }, data: { mapping, status: "VALIDATED" }, select: { id: true } });
      const visible = plan.rows.filter(
        (row) =>
          input.filter === "all" ||
          (input.filter === "errors"
            ? row.action === "error"
            : input.filter === "new"
              ? row.action === "create" || row.action === "variant"
              : row.action === "update" || row.action === "same"),
      );
      return json({
        counts: plan.counts,
        total: visible.length,
        pageSize: PAGE_SIZE,
        rows: visible.slice((input.page - 1) * PAGE_SIZE, input.page * PAGE_SIZE).map((row) => ({
          line: row.line,
          action: row.action,
          name: row.name,
          variant: variantLabel(row),
          sku: row.sku,
          barcode: row.barcode,
          category: categoryPath(row),
          supplier: row.supplier,
          purchasePrice: row.purchasePrice,
          purchaseCurrency: row.purchaseCurrency ?? "UAH",
          salePrice: row.salePrice,
          saleCurrency: row.saleCurrency ?? "UAH",
          quantity: row.quantity,
          unit: row.unit ?? row.match?.unit ?? "PCS",
          existing: row.match ? { name: row.match.name, sku: row.match.sku } : null,
          changes: row.action === "update" || row.action === "variant" ? row.changes : [],
          errors: row.errors,
          info: row.info,
        })),
      });
    },
    { timeout: 60_000 },
  );
}
export type ImportPreview = Awaited<ReturnType<typeof previewImport>>;

export async function commitImport(ctx: RequestContext, id: string, input: ImportCommitInput, operationKey: string) {
  assertCan(ctx, "data.import");
  return withTenant(
    ctx.tenantId,
    (tx) =>
      once(tx, ctx, { key: operationKey, operation: "import.commit", request: { id, ...input } }, async () => {
        await tx.$queryRaw`SELECT id FROM import_jobs WHERE id = ${id}::uuid FOR UPDATE`;
        const job = await findJob(tx, ctx, id);
        if (job.status !== "VALIDATED") throw conflict("Спочатку перегляньте, що буде завантажено.");
        const plan = await analyze(tx, ctx, job.rows as string[][], job.mapping as ImportMapping);
        const { expected } = input;
        const now = plan.counts;
        if (
          now.created !== expected.created ||
          now.variants !== expected.variants ||
          now.updated !== expected.updated ||
          now.errors !== expected.errors
        ) {
          throw conflict("Каталог змінився, поки ви переглядали файл. Перегляньте результат ще раз.");
        }
        const inserted = plan.rows.filter((row) => row.action === "create" || row.action === "variant");
        const updated = input.existing === "update" ? plan.rows.filter((row) => row.action === "update") : [];
        if (inserted.length === 0 && updated.length === 0)
          throw invalid("Завантажувати нічого: у файлі немає нових товарів або змін.");

        const references = await ensureReferences(tx, ctx, [...inserted, ...updated]);
        await updateProducts(
          tx,
          [...updated, ...inserted.filter((row) => row.action === "variant" && input.existing === "update")],
          references,
        );
        await updateVariants(tx, updated);
        const stocked = await insertRows(tx, ctx, inserted, references, plan.rates);

        const result = {
          created: now.created,
          variants: inserted.length,
          updated: updated.length,
          skipped: now.same + (input.existing === "skip" ? now.updated : 0),
          errors: now.errors,
          stocked,
          categories: references.createdCategories,
          suppliers: references.createdSuppliers,
        };
        // Вміст файлу більше не потрібен: зберігається лише підсумок.
        await tx.importJob.update({
          where: { id },
          data: { status: "COMPLETED", completedAt: new Date(), result, rows: [] },
          select: { id: true },
        });
        await audit(tx, ctx, {
          action: "import.products",
          entityType: "import",
          entityId: id,
          summary: `Імпорт «${job.fileName}»: нових товарів ${result.created}, варіантів ${result.variants}, оновлено ${result.updated}`,
          changes: {
            ...result,
            updates: updated
              .slice(0, 200)
              .map((row) => ({ sku: row.match!.sku, changes: row.changes.map((change) => ({ ...change })) })),
          },
        });
        return result;
      }),
    { timeout: 180_000 },
  );
}
export type ImportResult = Awaited<ReturnType<typeof commitImport>>;

interface References {
  categoryId: (row: ImportRow) => string | null;
  supplierId: (row: ImportRow) => string | null;
  createdCategories: number;
  createdSuppliers: number;
}

/** Знаходить категорії та постачальників за назвою і створює ті, яких ще немає. */
async function ensureReferences(tx: Tx, ctx: RequestContext, rows: PlannedRow[]): Promise<References> {
  const categories = new Map<string, string>();
  const key = (parentId: string | null, name: string): string => `${parentId ?? ""}|${normalizeSearch(name)}`;
  for (const category of await tx.category.findMany({ select: { id: true, name: true, parentId: true } }))
    categories.set(key(category.parentId, category.name), category.id);
  let createdCategories = 0;
  const ensureCategory = async (parentId: string | null, name: string): Promise<string> => {
    const known = categories.get(key(parentId, name));
    if (known) return known;
    const { id } = await tx.category.create({ data: { tenantId: ctx.tenantId, name, parentId }, select: { id: true } });
    categories.set(key(parentId, name), id);
    createdCategories += 1;
    return id;
  };
  const suppliers = new Map(
    (await tx.supplier.findMany({ select: { id: true, name: true } })).map((s) => [normalizeSearch(s.name), s.id]),
  );
  let createdSuppliers = 0;
  for (const row of rows) {
    if (row.category) {
      const parent = await ensureCategory(null, row.category);
      if (row.subcategory) await ensureCategory(parent, row.subcategory);
    }
    if (row.supplier && !suppliers.has(normalizeSearch(row.supplier))) {
      const { id } = await tx.supplier.create({
        data: { tenantId: ctx.tenantId, name: row.supplier },
        select: { id: true },
      });
      suppliers.set(normalizeSearch(row.supplier), id);
      createdSuppliers += 1;
    }
  }
  return {
    categoryId: (row) => {
      if (!row.category) return null;
      const parent = categories.get(key(null, row.category)) ?? null;
      return row.subcategory ? (categories.get(key(parent, row.subcategory)) ?? null) : parent;
    },
    supplierId: (row) => (row.supplier ? (suppliers.get(normalizeSearch(row.supplier)) ?? null) : null),
    createdCategories,
    createdSuppliers,
  };
}

const PRODUCT_LEVEL: ReadonlySet<ImportField> = new Set([
  "name",
  "category",
  "supplier",
  "unit",
  "description",
  "notes",
]);

type Values = Partial<Record<ImportField, string | null>>;

/** Оновлення йдуть пачками. Порожнє значення (NULL) означає «без змін»: імпорт ніколи нічого не стирає. */
async function updateProducts(tx: Tx, rows: PlannedRow[], references: References): Promise<void> {
  const byProduct = new Map<string, Values>();
  for (const row of rows) {
    const values = byProduct.get(row.match!.product_id) ?? {};
    for (const { field, after } of row.changes) {
      if (PRODUCT_LEVEL.has(field))
        values[field] =
          field === "category" ? references.categoryId(row) : field === "supplier" ? references.supplierId(row) : after;
    }
    byProduct.set(row.match!.product_id, values);
  }
  for (const part of chunks([...byProduct])) {
    const column = (field: ImportField): (string | null)[] => part.map(([, values]) => values[field] ?? null);
    await tx.$executeRaw`
      UPDATE products p SET name = COALESCE(k.name, p.name), category_id = COALESCE(k.category_id, p.category_id), supplier_id = COALESCE(k.supplier_id, p.supplier_id),
        unit = COALESCE(k.unit::"UnitOfMeasure", p.unit), description = COALESCE(k.description, p.description), notes = COALESCE(k.notes, p.notes), updated_at = now()
      FROM unnest(${part.map(([id]) => id)}::uuid[], ${column("name")}::text[], ${column("category")}::uuid[], ${column("supplier")}::uuid[], ${column("unit")}::text[],
        ${column("description")}::text[], ${column("notes")}::text[]) AS k(id, name, category_id, supplier_id, unit, description, notes)
      WHERE p.id = k.id`;
  }
}

async function updateVariants(tx: Tx, rows: PlannedRow[]): Promise<void> {
  const changed = rows
    .map((row) => ({
      id: row.match!.id,
      values: Object.fromEntries(
        row.changes.filter(({ field }) => !PRODUCT_LEVEL.has(field)).map(({ field, after }) => [field, after]),
      ) as Values,
    }))
    .filter(({ values }) => Object.keys(values).length > 0);
  for (const part of chunks(changed)) {
    const column = (field: ImportField): (string | null)[] => part.map(({ values }) => values[field] ?? null);
    await tx.$executeRaw`
      UPDATE product_variants v SET sku = COALESCE(k.sku, v.sku), barcode = COALESCE(k.barcode, v.barcode), color = COALESCE(k.color, v.color), size = COALESCE(k.size, v.size),
        model = COALESCE(k.model, v.model), configuration = COALESCE(k.configuration, v.configuration), purchase_price = COALESCE(k.purchase_price, v.purchase_price),
        purchase_currency = COALESCE(k.purchase_currency::"CurrencyCode", v.purchase_currency), sale_price = COALESCE(k.sale_price, v.sale_price),
        sale_currency = COALESCE(k.sale_currency::"CurrencyCode", v.sale_currency), min_stock = COALESCE(k.min_stock, v.min_stock), weight_kg = COALESCE(k.weight_kg, v.weight_kg),
        storage_location = COALESCE(k.storage_location, v.storage_location), updated_at = now()
      FROM unnest(${part.map(({ id }) => id)}::uuid[], ${column("sku")}::text[], ${column("barcode")}::text[], ${column("color")}::text[], ${column("size")}::text[], ${column("model")}::text[],
        ${column("configuration")}::text[], ${column("purchasePrice")}::numeric[], ${column("purchaseCurrency")}::text[], ${column("salePrice")}::numeric[], ${column("saleCurrency")}::text[],
        ${column("minStock")}::numeric[], ${column("weightKg")}::numeric[], ${column("storageLocation")}::text[])
        AS k(id, sku, barcode, color, size, model, configuration, purchase_price, purchase_currency, sale_price, sale_currency, min_stock, weight_kg, storage_location)
      WHERE v.id = k.id`;
  }
}

/** Нові товари, варіанти та їхні початкові залишки. Повертає кількість позицій, оприбуткованих на склад. */
async function insertRows(
  tx: Tx,
  ctx: RequestContext,
  rows: PlannedRow[],
  references: References,
  rates: RateTable,
): Promise<number> {
  if (rows.length === 0) return 0;
  const showCosts = can(ctx, "costs.view");
  const products = new Map<string, Prisma.ProductCreateManyInput & { id: string }>();
  for (const row of rows) {
    if (row.action !== "create") continue;
    const key = normalizeSearch(row.name);
    const product = products.get(key) ?? {
      id: newId(),
      tenantId: ctx.tenantId,
      createdById: ctx.userId,
      name: row.name,
    };
    product.categoryId ??= references.categoryId(row);
    product.supplierId ??= references.supplierId(row);
    product.unit ??= row.unit ?? undefined;
    product.description ??= row.description;
    product.notes ??= row.notes;
    products.set(key, product);
  }
  for (const part of chunks([...products.values()])) await tx.product.createMany({ data: part });

  const skus = await assignSkus(tx, ctx.tenantId, rows);
  const orders = new Map<string, number>();
  const variants = rows.map((row, index) => {
    const productId = row.match?.product_id ?? products.get(normalizeSearch(row.name))!.id;
    const sortOrder = orders.get(productId) ?? (row.match ? 1000 : 0);
    orders.set(productId, sortOrder + 1);
    return {
      id: newId(),
      tenantId: ctx.tenantId,
      productId,
      sku: skus[index]!,
      barcode: row.barcode,
      color: row.color,
      size: row.size,
      model: row.model,
      configuration: row.configuration,
      purchasePrice: showCosts ? row.purchasePrice : null,
      purchaseCurrency: (showCosts ? row.purchaseCurrency : null) ?? ("UAH" as const),
      salePrice: row.salePrice ?? "0",
      saleCurrency: row.saleCurrency ?? ("UAH" as const),
      minStock: row.minStock ?? "0",
      weightKg: row.weightKg,
      storageLocation: row.storageLocation,
      sortOrder,
    };
  });
  for (const part of chunks(variants)) await tx.productVariant.createMany({ data: part });

  const warehouse = await assertWarehouse(tx, null);
  const lines = rows.flatMap((row, index): StockLine[] => {
    if (!row.quantity) return [];
    const quantity = dec(row.quantity);
    const cost =
      showCosts && row.purchasePrice
        ? roundCost(
            dec(row.purchasePrice)
              .times(rateOf(rates, row.purchaseCurrency ?? "UAH"))
              .times(quantity),
          )
        : dec(0);
    return [
      {
        warehouseId: warehouse.id,
        variantId: variants[index]!.id,
        type: "RECEIPT",
        quantity,
        cost,
        reason: "Початковий залишок (імпорт)",
      },
    ];
  });
  await applyStock(tx, ctx, { referenceType: "IMPORT" }, lines);
  return lines.length;
}
