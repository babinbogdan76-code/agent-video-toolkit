import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { dec } from "@/lib/decimal";
import type { RoleKey } from "@/lib/permissions";
import { productSchema } from "@/lib/schemas/catalog";
import { type purchasePaymentSchema, purchaseSchema } from "@/lib/schemas/purchases";
import { returnSchema, saleSchema } from "@/lib/schemas/sales";
import { type RequestContext, loadContext } from "@/server/auth/context";
import { createOrganization } from "@/server/auth/organization";
import { db } from "@/server/db/client";
import { type Tx, withTenant } from "@/server/db/tenant";
import { createProduct } from "@/server/services/products";
import { addPurchasePayment, createPurchase, getPurchase, receivePurchase } from "@/server/services/purchases";
import { createReturn } from "@/server/services/returns";
import { createSale } from "@/server/services/sales";
import { createSupplier } from "@/server/services/suppliers";
import { today } from "../../support/dates";

/** Ключ операції, як його створює браузер. */
export const key = (): string => randomUUID();

export async function createUser(name = "Тест"): Promise<{ id: string; name: string; email: string }> {
  return db().user.create({
    data: { name, email: `${randomUUID()}@example.test`, emailVerified: true },
    select: { id: true, name: true, email: true },
  });
}

export async function contextFor(
  user: { id: string; name: string; email: string },
  tenantId: string,
): Promise<RequestContext> {
  const ctx = await loadContext({
    sessionId: randomUUID(),
    userId: user.id,
    name: user.name,
    email: user.email,
    activeTenantId: tenantId,
  });
  if (!ctx) throw new Error("Немає доступу до організації");
  return ctx;
}

interface OrgOptions {
  costingMethod?: "WEIGHTED_AVERAGE" | "FIFO";
  allowNegativeStock?: boolean;
}

/** Кожен тест працює у власній організації, тому тести не заважають одне одному. */
export async function createOrg(options: OrgOptions = {}): Promise<RequestContext> {
  const user = await createUser("Власник");
  const tenantId = await createOrganization({ name: "Тестова організація", userId: user.id });
  if (Object.keys(options).length > 0) await db().settings.update({ where: { tenantId }, data: options });
  return contextFor(user, tenantId);
}

export async function addMember(
  owner: RequestContext,
  role: RoleKey,
  categoryScope: string[] = [],
): Promise<RequestContext> {
  const user = await createUser(role);
  const { id: roleId } = await db().role.findFirstOrThrow({
    where: { tenantId: owner.tenantId, key: role },
    select: { id: true },
  });
  await db().membership.create({ data: { tenantId: owner.tenantId, userId: user.id, roleId, categoryScope } });
  return contextFor(user, owner.tenantId);
}

export const inTenant = <T>(ctx: RequestContext, work: (tx: Tx) => Promise<T>): Promise<T> =>
  withTenant(ctx.tenantId, work);

interface ProductOptions {
  name?: string;
  price?: string;
  cost?: string | null;
  quantity?: string | null;
  unit?: "PCS" | "KG";
  minStock?: string;
  barcode?: string | null;
  sku?: string | null;
  weightKg?: string | null;
  categoryId?: string | null;
  supplierId?: string | null;
}

export async function addProduct(
  ctx: RequestContext,
  options: ProductOptions = {},
): Promise<{ id: string; variantId: string }> {
  const created = await createProduct(
    ctx,
    productSchema.parse({
      name: options.name ?? `Товар ${randomUUID().slice(0, 8)}`,
      unit: options.unit,
      categoryId: options.categoryId,
      supplierId: options.supplierId,
      variants: [
        {
          salePrice: options.price ?? "100",
          purchasePrice: options.cost ?? "60",
          openingQuantity: options.quantity ?? null,
          minStock: options.minStock ?? "0",
          barcode: options.barcode,
          sku: options.sku,
          weightKg: options.weightKg,
        },
      ],
    }),
    key(),
  );
  return { id: created.id, variantId: created.variantIds[0]! };
}

export async function stockOf(
  ctx: RequestContext,
  variantId: string,
  warehouseId?: string,
): Promise<{ quantity: string; cost: string }> {
  const sum = await db().stockBalance.aggregate({
    where: { tenantId: ctx.tenantId, variantId, warehouseId },
    _sum: { quantity: true, totalCost: true },
  });
  return { quantity: dec(sum._sum.quantity).toFixed(), cost: dec(sum._sum.totalCost).toFixed() };
}

export const defaultWarehouse = async (ctx: RequestContext): Promise<string> =>
  (await db().warehouse.findFirstOrThrow({ where: { tenantId: ctx.tenantId, isDefault: true }, select: { id: true } }))
    .id;

type SaleValues = z.input<typeof saleSchema>;

export async function sell(
  ctx: RequestContext,
  items: SaleValues["items"],
  total: string,
  extra: Partial<SaleValues> & { key?: string } = {},
) {
  const { key: operationKey, ...values } = extra;
  const input = saleSchema.parse({
    items,
    expectedTotal: total,
    payments: dec(total).isZero() ? [] : [{ method: "CASH", amount: total }],
    ...values,
  });
  return createSale(ctx, input, operationKey ?? key());
}

export const giveBack = (
  ctx: RequestContext,
  saleId: string,
  values: z.input<typeof returnSchema>,
  operationKey = key(),
) => createReturn(ctx, saleId, returnSchema.parse(values), operationKey);

export async function orderPurchase(
  ctx: RequestContext,
  values: Partial<z.input<typeof purchaseSchema>> & Pick<z.input<typeof purchaseSchema>, "items">,
) {
  const supplierId =
    values.supplierId ??
    (
      await createSupplier(ctx, {
        name: `Постачальник ${randomUUID().slice(0, 8)}`,
        contactName: null,
        phone: null,
        email: null,
        address: null,
        currency: "UAH",
        notes: null,
      })
    ).id;
  const { id } = await createPurchase(
    ctx,
    purchaseSchema.parse({
      warehouseId: await defaultWarehouse(ctx),
      orderDate: "2026-12-01",
      currency: "UAH",
      exchangeRate: "1",
      place: true,
      ...values,
      supplierId,
    }),
    key(),
  );
  return inTenant(ctx, (tx) => getPurchase(tx, ctx, id));
}

/** quantities: скільки отримати за кожним рядком. Без них приймається все, що залишилося. */
export async function receive(
  ctx: RequestContext,
  purchaseId: string,
  quantities?: (string | null)[],
  operationKey = key(),
) {
  const purchase = await inTenant(ctx, (tx) => getPurchase(tx, ctx, purchaseId));
  const items = purchase.items
    .map((item, index) => ({ itemId: item.id, quantity: quantities ? quantities[index] : item.remaining }))
    .filter(
      (item): item is { itemId: string; quantity: string } => Boolean(item.quantity) && !dec(item.quantity).isZero(),
    );
  return receivePurchase(ctx, purchaseId, { warehouseId: purchase.warehouse.id, comment: null, items }, operationKey);
}

export const payPurchase = (
  ctx: RequestContext,
  id: string,
  values: Partial<z.output<typeof purchasePaymentSchema>> & { amount: string },
) =>
  addPurchasePayment(
    ctx,
    id,
    {
      direction: "OUT",
      method: "CASHLESS",
      currency: "UAH",
      exchangeRate: "1",
      settledAmount: null,
      paidAt: today(),
      comment: null,
      ...values,
    },
    key(),
  );
