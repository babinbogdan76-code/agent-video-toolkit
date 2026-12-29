import "server-only";
import type { z } from "zod";
import { PRODUCTS_FORMS, formatCount } from "@/lib/format";
import type { categorySchema } from "@/lib/schemas/catalog";
import { json } from "@/server/api/json";
import { audit, diffFields } from "@/server/audit";
import { type RequestContext, assertCan } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";
import { conflict, invalid, notFound } from "@/server/errors";

type CategoryInput = z.output<typeof categorySchema>;

interface CategoryRow {
  id: string;
  name: string;
  parent_id: string | null;
  product_count: number;
}

export interface CategoryNode {
  id: string;
  name: string;
  parentId: string | null;
  /** Кількість активних товарів разом із підкатегоріями. */
  productCount: number;
  children: CategoryNode[];
}

/** Дерево категорій. Працівник з обмеженням бачить лише дозволені. */
export async function categoryTree(tx: Tx, ctx: RequestContext): Promise<CategoryNode[]> {
  const rows = await tx.$queryRaw<CategoryRow[]>`
    SELECT c.id, c.name, c.parent_id,
      (SELECT COUNT(*) FROM products p WHERE p.tenant_id = c.tenant_id AND p.category_id = c.id AND p.archived_at IS NULL)::int AS product_count
    FROM categories c WHERE c.tenant_id = ${ctx.tenantId}::uuid
    ORDER BY c.sort_order, c.name COLLATE "uk-x-icu"`;
  const allowed = rows.filter((row) => !ctx.categoryScope || ctx.categoryScope.includes(row.id));
  const node = (row: CategoryRow): CategoryNode => {
    const children = allowed.filter((child) => child.parent_id === row.id).map(node);
    return {
      id: row.id,
      name: row.name,
      parentId: row.parent_id,
      children,
      productCount: row.product_count + children.reduce((total, child) => total + child.productCount, 0),
    };
  };
  return allowed.filter((row) => !row.parent_id || !allowed.some((parent) => parent.id === row.parent_id)).map(node);
}

/** Два рівні: категорія та підкатегорія. Глибше дерево на екрані телефона лише заважає. */
async function assertParent(tx: Tx, parentId: string | null, selfId?: string): Promise<void> {
  if (!parentId) return;
  if (parentId === selfId)
    throw invalid("Категорія не може бути підкатегорією самої себе.", { parentId: "Оберіть іншу категорію" });
  const parent = await tx.category.findFirst({ where: { id: parentId }, select: { parentId: true } });
  if (!parent) throw notFound("Батьківську категорію");
  if (parent.parentId)
    throw invalid("Підкатегорія не може мати власних підкатегорій.", { parentId: "Оберіть категорію верхнього рівня" });
  if (selfId && (await tx.category.findFirst({ where: { parentId: selfId }, select: { id: true } }))) {
    throw invalid("Ця категорія вже має підкатегорії, тому не може стати підкатегорією.", {
      parentId: "Спочатку перенесіть її підкатегорії",
    });
  }
}

export async function createCategory(ctx: RequestContext, input: CategoryInput) {
  assertCan(ctx, "products.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    if (ctx.categoryScope && (!input.parentId || !ctx.categoryScope.includes(input.parentId))) {
      throw invalid("Створіть підкатегорію в одній із дозволених вам категорій.", {
        parentId: "Оберіть дозволену категорію",
      });
    }
    await assertParent(tx, input.parentId);
    const category = await tx.category.create({
      data: { ...input, tenantId: ctx.tenantId },
      select: { id: true, name: true, parentId: true },
    });
    await audit(tx, ctx, {
      action: "category.create",
      entityType: "category",
      entityId: category.id,
      summary: `Додано категорію «${input.name}»`,
    });
    return category;
  });
}

export async function updateCategory(ctx: RequestContext, id: string, input: CategoryInput) {
  assertCan(ctx, "products.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const before = await tx.category.findFirst({
      where: { id, ...(ctx.categoryScope ? { id: { in: [...ctx.categoryScope], equals: id } } : {}) },
    });
    if (!before) throw notFound("Категорію");
    await assertParent(tx, input.parentId, id);
    const changes = diffFields(before, input);
    if (changes) {
      await tx.category.update({ where: { id }, data: input, select: { id: true } });
      await audit(tx, ctx, {
        action: "category.update",
        entityType: "category",
        entityId: id,
        summary: `Змінено категорію «${input.name}»`,
        changes,
      });
    }
    return { id };
  });
}

export async function deleteCategory(ctx: RequestContext, id: string) {
  assertCan(ctx, "products.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const category = await tx.category.findFirst({
      where: { id, ...(ctx.categoryScope ? { AND: { id: { in: [...ctx.categoryScope] } } } : {}) },
      include: { _count: { select: { products: true, children: true, inventoryCounts: true } } },
    });
    if (!category) throw notFound("Категорію");
    if (category._count.children > 0) throw conflict("Спочатку видаліть або перенесіть підкатегорії.");
    if (category._count.products > 0) {
      throw conflict(
        `У категорії є ${formatCount(category._count.products, PRODUCTS_FORMS)} (разом з архівними). Спочатку перенесіть їх в іншу категорію.`,
      );
    }
    if (category._count.inventoryCounts > 0)
      throw conflict(
        "За цією категорією проводилася інвентаризація, тому видалити її не можна. Її можна перейменувати.",
      );
    // Без категорії працівник, якого нею обмежено, не побачив би жодного товару, і ніхто не зрозумів би чому.
    const limited = await tx.membership.findMany({
      where: { status: "ACTIVE", categoryScope: { has: id } },
      select: { user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    });
    if (limited.length > 0) {
      throw conflict(
        `Цією категорією обмежено доступ: ${limited.map((member) => member.user.name).join(", ")}. Спочатку змініть його в розділі «Користувачі».`,
      );
    }
    await tx.category.delete({ where: { id }, select: { id: true } });
    await audit(tx, ctx, {
      action: "category.delete",
      entityType: "category",
      entityId: id,
      summary: `Видалено категорію «${category.name}»`,
    });
    return { ok: true };
  });
}

/** Плоский список для полів вибору: «Чохли» і «Чохли / Силіконові». */
export async function categoryOptions(
  tx: Tx,
  ctx: RequestContext,
): Promise<{ id: string; name: string; parentId: string | null }[]> {
  const tree = await categoryTree(tx, ctx);
  return json(
    tree.flatMap((node) => [
      { id: node.id, name: node.name, parentId: node.parentId },
      ...node.children.map((child) => ({
        id: child.id,
        name: `${node.name} / ${child.name}`,
        parentId: child.parentId,
      })),
    ]),
  );
}
