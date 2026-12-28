import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { dec, roundCost, toPlain } from "@/lib/decimal";
import { rateOf } from "@/lib/domain/currency";
import { PRODUCTS_FORMS, formatCount, formatQuantity, variantLabel } from "@/lib/format";
import type { BulkInput, ProductInput, VariantInput } from "@/lib/schemas/catalog";
import { json } from "@/server/api/json";
import { audit, diffFields } from "@/server/audit";
import { type RequestContext, assertCan } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { conflict, invalid, notFound } from "@/server/errors";
import { once } from "@/server/idempotency";
import { categoryScope } from "@/server/repositories/catalog";
import { nextNumbers } from "@/server/services/numbers";
import { loadRates } from "@/server/services/rates";
import { applyStock, assertQuantityFitsUnit, assertWarehouse } from "@/server/services/stock";
import { deleteStoredFiles } from "@/server/services/attachments";

const variantData = (variant: VariantInput, showCosts: boolean) => ({
  barcode: variant.barcode,
  color: variant.color,
  size: variant.size,
  model: variant.model,
  configuration: variant.configuration,
  salePrice: variant.salePrice,
  saleCurrency: variant.saleCurrency,
  minStock: variant.minStock,
  weightKg: variant.weightKg,
  storageLocation: variant.storageLocation,
  ...(showCosts ? { purchasePrice: variant.purchasePrice, purchaseCurrency: variant.purchaseCurrency } : {}),
});

/** Товари поза дозволеними категоріями для працівника не існують, навіть якщо він знає посилання. */
async function assertInScope(tx: Tx, ctx: RequestContext, productIds: string[]): Promise<void> {
  const rows = await tx.$queryRaw<{ count: number }[]>`
    SELECT COUNT(*)::int AS count FROM products p
    WHERE p.id = ANY(${productIds}::uuid[]) AND ${categoryScope(ctx, Prisma.sql`p.category_id`)}`;
  if (rows[0]?.count !== new Set(productIds).size) throw notFound("Товар");
}

async function assertReferences(
  tx: Tx,
  ctx: RequestContext,
  input: { categoryId: string | null; supplierId: string | null },
): Promise<void> {
  if (input.categoryId && !(await tx.category.findFirst({ where: { id: input.categoryId }, select: { id: true } }))) {
    throw invalid("Обраної категорії вже немає.", { categoryId: "Оберіть іншу категорію" });
  }
  if (ctx.categoryScope && (!input.categoryId || !ctx.categoryScope.includes(input.categoryId))) {
    throw invalid("Вам дозволено працювати лише з окремими категоріями.", {
      categoryId: "Оберіть дозволену категорію",
    });
  }
  if (input.supplierId && !(await tx.supplier.findFirst({ where: { id: input.supplierId }, select: { id: true } }))) {
    throw invalid("Обраного постачальника вже немає.", { supplierId: "Оберіть іншого постачальника" });
  }
}

/** Заповнює порожні артикули номерами SF-00001. Зайнятий вручну номер пропускається. */
export async function assignSkus(tx: Tx, tenantId: string, variants: { sku: string | null }[]): Promise<string[]> {
  const missing = variants.filter((variant) => !variant.sku).length;
  const generated: string[] = [];
  while (generated.length < missing) {
    const candidates = await nextNumbers(tx, tenantId, "PRODUCT", missing - generated.length);
    const taken = new Set(
      (await tx.productVariant.findMany({ where: { sku: { in: candidates } }, select: { sku: true } })).map(
        (v) => v.sku,
      ),
    );
    generated.push(...candidates.filter((sku) => !taken.has(sku) && !variants.some((v) => v.sku === sku)));
  }
  return variants.map((variant) => variant.sku ?? generated.shift()!);
}

export async function createProduct(ctx: RequestContext, input: ProductInput, operationKey: string) {
  assertCan(ctx, "products.manage");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: "product.create", request: input }, () =>
      insertProduct(tx, ctx, input),
    ),
  );
}

export async function insertProduct(
  tx: Tx,
  ctx: RequestContext,
  input: ProductInput,
): Promise<{ id: string; variantIds: string[] }> {
  await assertReferences(tx, ctx, input);
  const showCosts = ctx.permissions.has("costs.view");
  const { variants, ...fields } = input;
  const product = await tx.product.create({
    data: { ...fields, tenantId: ctx.tenantId, createdById: ctx.userId },
    select: { id: true },
  });
  const skus = await assignSkus(tx, ctx.tenantId, variants);
  const created = await tx.productVariant.createManyAndReturn({
    data: variants.map((variant, index) => ({
      ...variantData(variant, showCosts),
      tenantId: ctx.tenantId,
      productId: product.id,
      sku: skus[index]!,
      sortOrder: index,
    })),
    select: { id: true, sortOrder: true },
  });
  const variantIds = created.sort((a, b) => a.sortOrder - b.sortOrder).map((variant) => variant.id);

  await receiveOpeningStock(
    tx,
    ctx,
    input,
    variants.map((variant, index) => ({ id: variantIds[index]!, variant })),
  );
  await audit(tx, ctx, {
    action: "product.create",
    entityType: "product",
    entityId: product.id,
    summary: `Додано товар «${input.name}»`,
  });
  return { id: product.id, variantIds };
}

/** Початковий залишок нових варіантів: звичайне надходження на основний склад за закупівельною ціною картки. */
async function receiveOpeningStock(
  tx: Tx,
  ctx: RequestContext,
  product: ProductInput,
  entries: { id: string; variant: VariantInput }[],
): Promise<void> {
  const stocked = entries.filter(({ variant }) => dec(variant.openingQuantity).greaterThan(0));
  if (stocked.length === 0) return;
  assertCan(ctx, "stock.adjust");
  const warehouse = await assertWarehouse(tx, null);
  const rates = await loadRates(tx, ctx);
  await applyStock(
    tx,
    ctx,
    { referenceType: "MANUAL" },
    stocked.map(({ id, variant }) => {
      const quantity = dec(variant.openingQuantity);
      assertQuantityFitsUnit(quantity, product.unit, product.name);
      const price = ctx.permissions.has("costs.view") && variant.purchasePrice ? dec(variant.purchasePrice) : dec(0);
      const cost = price.isZero()
        ? dec(0)
        : roundCost(price.times(rateOf(rates, variant.purchaseCurrency)).times(quantity));
      return {
        warehouseId: warehouse.id,
        variantId: id,
        type: "RECEIPT" as const,
        quantity,
        cost,
        reason: "Початковий залишок",
      };
    }),
  );
}

export async function updateProduct(ctx: RequestContext, id: string, input: ProductInput) {
  assertCan(ctx, "products.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    await assertInScope(tx, ctx, [id]);
    await assertReferences(tx, ctx, input);
    const showCosts = ctx.permissions.has("costs.view");
    const before = await tx.product.findFirstOrThrow({ where: { id }, include: { variants: true } });
    const { variants, ...fields } = input;

    const known = new Map(before.variants.map((variant) => [variant.id, variant]));
    if (variants.some((variant) => variant.id && !known.has(variant.id))) throw notFound("Варіант товару");
    const removed = before.variants.filter(
      (variant) => !variant.archivedAt && !variants.some((v) => v.id === variant.id),
    );
    if (
      fields.unit !== before.unit &&
      (await tx.stockMovement.findFirst({ where: { variantId: { in: [...known.keys()] } }, select: { id: true } }))
    ) {
      throw invalid("Одиницю виміру не можна змінити: за товаром уже є рух на складі.", {
        unit: "За товаром уже є операції",
      });
    }

    // Спершу прибираємо видалені варіанти, щоб їхні артикули та штрихкоди могли отримати нові.
    for (const variant of removed) await removeVariant(tx, variant, variantLabel(variant) || variant.sku);
    await tx.product.update({ where: { id }, data: fields, select: { id: true } });

    const skus = await assignSkus(tx, ctx.tenantId, variants);
    const changes: Record<string, Prisma.InputJsonValue> = {};
    const added: { id: string; variant: VariantInput }[] = [];
    for (const [index, variant] of variants.entries()) {
      const data = { ...variantData(variant, showCosts), sku: skus[index]!, sortOrder: index };
      if (variant.id) {
        const previous = known.get(variant.id)!;
        const diff = diffFields(previous, data);
        if (!diff) continue;
        await tx.productVariant.update({
          where: { id: variant.id },
          data: { ...data, archivedAt: null },
          select: { id: true },
        });
        changes[previous.sku] = diff;
      } else {
        added.push({
          variant,
          ...(await tx.productVariant.create({
            data: { ...data, tenantId: ctx.tenantId, productId: id },
            select: { id: true },
          })),
        });
        changes[skus[index]!] = "Новий варіант";
      }
    }
    await receiveOpeningStock(tx, ctx, input, added);
    const productDiff = diffFields(before, fields);
    if (productDiff) changes.product = productDiff;
    if (removed.length > 0) changes.removed = removed.map((variant) => variant.sku);
    if (Object.keys(changes).length > 0) {
      await tx.product.update({ where: { id }, data: { updatedAt: new Date() }, select: { id: true } });
      await audit(tx, ctx, {
        action: "product.update",
        entityType: "product",
        entityId: id,
        summary: `Змінено товар «${input.name}»`,
        changes,
      });
    }
    return { id };
  });
}

/** Варіант без історії видаляється, з історією архівується. Варіант із залишком прибрати не можна. */
async function removeVariant(
  tx: Tx,
  variant: { id: string; sku: string; archivedAt: Date | null },
  label: string,
): Promise<void> {
  const stock = await tx.stockBalance.aggregate({ where: { variantId: variant.id }, _sum: { quantity: true } });
  if (!dec(stock._sum.quantity).isZero()) {
    throw conflict(`Варіант «${label}» ще є на складі. Спочатку продайте або спишіть залишок.`);
  }
  if (await hasHistory(tx, [variant.id])) {
    await tx.productVariant.update({
      where: { id: variant.id },
      data: { archivedAt: new Date() },
      select: { id: true },
    });
  } else {
    await tx.productVariant.delete({ where: { id: variant.id }, select: { id: true } });
  }
}

async function hasHistory(tx: Tx, variantIds: string[]): Promise<boolean> {
  const rows = await tx.$queryRaw<{ used: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM stock_balances WHERE variant_id = ANY(${variantIds}::uuid[]))
        OR EXISTS (SELECT 1 FROM purchase_items WHERE variant_id = ANY(${variantIds}::uuid[]))
        OR EXISTS (SELECT 1 FROM sale_items WHERE variant_id = ANY(${variantIds}::uuid[]))
        OR EXISTS (SELECT 1 FROM inventory_items WHERE variant_id = ANY(${variantIds}::uuid[])) AS used`;
  return rows[0]?.used ?? true;
}

export async function duplicateProduct(ctx: RequestContext, id: string, operationKey: string) {
  assertCan(ctx, "products.manage");
  return withTenant(ctx.tenantId, (tx) =>
    once(tx, ctx, { key: operationKey, operation: "product.duplicate", request: { id } }, async () => {
      await assertInScope(tx, ctx, [id]);
      const source = await tx.product.findFirstOrThrow({
        where: { id },
        include: {
          variants: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" } },
          attachments: { orderBy: { sortOrder: "asc" } },
        },
      });
      const { variants, attachments } = source;
      const created = await tx.product.create({
        data: {
          tenantId: ctx.tenantId,
          name: `${source.name} (копія)`.slice(0, 200),
          description: source.description,
          categoryId: source.categoryId,
          supplierId: source.supplierId,
          unit: source.unit,
          notes: source.notes,
          createdById: ctx.userId,
        },
        select: { id: true },
      });
      const skus = await assignSkus(
        tx,
        ctx.tenantId,
        variants.map(() => ({ sku: null })),
      );
      await tx.productVariant.createMany({
        data: variants.map((variant, index) => ({
          tenantId: ctx.tenantId,
          productId: created.id,
          sku: skus[index]!,
          color: variant.color,
          size: variant.size,
          model: variant.model,
          configuration: variant.configuration,
          purchasePrice: variant.purchasePrice,
          purchaseCurrency: variant.purchaseCurrency,
          salePrice: variant.salePrice,
          saleCurrency: variant.saleCurrency,
          minStock: variant.minStock,
          weightKg: variant.weightKg,
          storageLocation: variant.storageLocation,
          sortOrder: index,
        })),
      });
      // Фото спільні: файл у сховищі видаляється лише тоді, коли на нього не посилається жоден товар.
      await tx.attachment.createMany({
        data: attachments.map(({ storageKey, thumbKey, mimeType, sizeBytes, width, height, sortOrder }) => ({
          tenantId: ctx.tenantId,
          productId: created.id,
          createdById: ctx.userId,
          storageKey,
          thumbKey,
          mimeType,
          sizeBytes,
          width,
          height,
          sortOrder,
        })),
      });
      await audit(tx, ctx, {
        action: "product.create",
        entityType: "product",
        entityId: created.id,
        summary: `Створено копію товару «${source.name}»`,
      });
      return { id: created.id };
    }),
  );
}

/** Масові дії та дії з одним товаром проходять тим самим шляхом, тому правила однакові. */
export async function bulkProducts(ctx: RequestContext, input: BulkInput) {
  assertCan(ctx, input.action === "delete" ? "products.delete" : "products.manage");
  const orphans: string[] = [];
  const result = await withTenant(
    ctx.tenantId,
    async (tx) => {
      const ids = [...new Set(input.ids)];
      await assertInScope(tx, ctx, ids);
      const products = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
      const count = formatCount(ids.length, PRODUCTS_FORMS);
      let summary: string;

      switch (input.action) {
        case "archive": {
          const inStock = await tx.$queryRaw<
            { name: string; quantity: Prisma.Decimal; unit: Prisma.ProductModel["unit"] }[]
          >`
            SELECT p.name, SUM(b.quantity) AS quantity, p.unit::text AS unit FROM products p
            JOIN product_variants v ON v.product_id = p.id JOIN stock_balances b ON b.variant_id = v.id
            WHERE p.id = ANY(${ids}::uuid[]) GROUP BY p.id HAVING bool_or(b.quantity <> 0) LIMIT 5`;
          if (inStock.length > 0) {
            throw conflict(
              `Не можна архівувати товар, який є на складі: ${inStock.map((p) => `«${p.name}» (${formatQuantity(p.quantity, p.unit)})`).join(", ")}. Спочатку продайте або спишіть залишок.`,
            );
          }
          await tx.product.updateMany({ where: { id: { in: ids } }, data: { archivedAt: new Date() } });
          summary = `Архівовано ${count}`;
          break;
        }
        case "restore":
          await tx.product.updateMany({ where: { id: { in: ids } }, data: { archivedAt: null } });
          summary = `Відновлено з архіву ${count}`;
          break;
        case "delete": {
          const variants = await tx.productVariant.findMany({
            where: { productId: { in: ids } },
            select: { id: true, productId: true },
          });
          const used: string[] = [];
          for (const product of products) {
            if (
              await hasHistory(
                tx,
                variants.filter((v) => v.productId === product.id).map((v) => v.id),
              )
            )
              used.push(product.name);
          }
          if (used.length > 0) {
            throw conflict(
              `Видалити не можна, бо за товаром є операції: ${used
                .slice(0, 5)
                .map((name) => `«${name}»`)
                .join(", ")}. Перенесіть його в архів, історія збережеться.`,
            );
          }
          const files = await tx.attachment.findMany({
            where: { productId: { in: ids } },
            select: { storageKey: true, thumbKey: true },
          });
          await tx.attachment.deleteMany({ where: { productId: { in: ids } } });
          await tx.productVariant.deleteMany({ where: { productId: { in: ids } } });
          await tx.product.deleteMany({ where: { id: { in: ids } } });
          const keys = files.flatMap((file) => [file.storageKey, file.thumbKey]);
          const shared = new Set(
            (
              await tx.attachment.findMany({
                where: { storageKey: { in: keys } },
                select: { storageKey: true, thumbKey: true },
              })
            ).flatMap((f) => [f.storageKey, f.thumbKey]),
          );
          orphans.push(...keys.filter((key) => !shared.has(key)));
          summary = `Видалено ${count}: ${products
            .slice(0, 10)
            .map((p) => p.name)
            .join(", ")}`;
          break;
        }
        case "category":
          await assertReferences(tx, ctx, { categoryId: input.categoryId, supplierId: null });
          await tx.product.updateMany({ where: { id: { in: ids } }, data: { categoryId: input.categoryId } });
          summary = `Змінено категорію, ${count}`;
          break;
        case "supplier":
          if (input.supplierId) await assertSupplier(tx, input.supplierId);
          await tx.product.updateMany({ where: { id: { in: ids } }, data: { supplierId: input.supplierId } });
          summary = `Змінено постачальника, ${count}`;
          break;
        case "price": {
          const factor = toPlain(dec(input.percent).div(100).plus(1));
          await tx.$executeRaw`
            UPDATE product_variants SET sale_price = ROUND(sale_price * ${factor}::numeric, 2), updated_at = now()
            WHERE product_id = ANY(${ids}::uuid[]) AND archived_at IS NULL`;
          summary = `Змінено ціну продажу на ${input.percent} %, ${count}`;
          break;
        }
        case "minStock":
          await tx.productVariant.updateMany({
            where: { productId: { in: ids }, archivedAt: null },
            data: { minStock: input.minStock },
          });
          summary = `Змінено мінімальний залишок на ${input.minStock}, ${count}`;
          break;
      }
      await audit(tx, ctx, {
        action: `product.${input.action}`,
        entityType: "product",
        entityId: ids.length === 1 ? ids[0] : null,
        summary,
        changes: { products: products.slice(0, 100).map((p) => p.name) },
      });
      return { count: ids.length };
    },
    { timeout: 60_000 },
  );
  await deleteStoredFiles(orphans);
  return result;
}

async function assertSupplier(tx: Tx, id: string): Promise<void> {
  if (!(await tx.supplier.findFirst({ where: { id }, select: { id: true } }))) throw notFound("Постачальника");
}

/** Повна картка товару. Закупівельні дані потрапляють у відповідь лише за дозволу costs.view. */
export async function getProduct(tx: Tx, ctx: RequestContext, id: string) {
  await assertInScope(tx, ctx, [id]);
  const product = await tx.product.findFirstOrThrow({
    where: { id },
    include: {
      category: { select: { id: true, name: true, parent: { select: { id: true, name: true } } } },
      supplier: { select: { id: true, name: true } },
      createdBy: { select: { name: true } },
      attachments: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { id: true, width: true, height: true } },
      variants: {
        orderBy: [{ archivedAt: { sort: "desc", nulls: "first" } }, { sortOrder: "asc" }, { id: "asc" }],
        omit: { searchText: true },
      },
    },
  });
  const balances = await tx.stockBalance.findMany({
    where: { variantId: { in: product.variants.map((variant) => variant.id) } },
    select: { variantId: true, quantity: true, totalCost: true, warehouse: { select: { id: true, name: true } } },
  });
  const showCosts = ctx.permissions.has("costs.view");
  return json({
    ...product,
    supplier: ctx.permissions.has("suppliers.view") ? product.supplier : null,
    variants: product.variants.map((variant) => {
      const own = balances.filter((balance) => balance.variantId === variant.id);
      const quantity = own.reduce((total, balance) => total.plus(dec(balance.quantity)), dec(0));
      const cost = own.reduce((total, balance) => total.plus(dec(balance.totalCost)), dec(0));
      return {
        ...variant,
        purchasePrice: showCosts ? variant.purchasePrice : null,
        quantity,
        stockCost: showCosts ? cost : null,
        unitCost: showCosts && !quantity.isZero() ? cost.div(quantity).toDecimalPlaces(4) : null,
        warehouses: own
          .filter((balance) => !dec(balance.quantity).isZero())
          .map((balance) => ({ ...balance.warehouse, quantity: balance.quantity })),
      };
    }),
  });
}
export type ProductDetails = Awaited<ReturnType<typeof getProduct>>;
