import "server-only";
import { newId } from "@/lib/id";
import { audit } from "@/server/audit";
import { type RequestContext, assertCan } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { AppError, invalid, notFound } from "@/server/errors";
import { logger } from "@/server/logger";
import { processImage } from "@/server/storage/images";
import { deleteObject, getObject, putObject } from "@/server/storage/s3";

const MAX_PHOTOS = 12;

/** Файл спершу потрапляє у сховище, потім запис у базу. Якщо база відмовила, файл одразу прибирається. */
export async function addAttachment(ctx: RequestContext, productId: string, file: Uint8Array) {
  assertCan(ctx, "products.manage");
  await withTenant(ctx.tenantId, async (tx) => {
    const product = await tx.product.findFirst({
      where: scoped(ctx, productId),
      select: { _count: { select: { attachments: true } } },
    });
    if (!product) throw notFound("Товар");
    if (product._count.attachments >= MAX_PHOTOS) throw invalid(`У товару може бути не більше ${MAX_PHOTOS} фото.`);
  });

  const image = await processImage(file);
  const base = `tenants/${ctx.tenantId}/products/${productId}/${newId()}`;
  const keys = { storageKey: `${base}.webp`, thumbKey: `${base}-thumb.webp` };
  await Promise.all([
    putObject(keys.storageKey, image.full, "image/webp"),
    putObject(keys.thumbKey, image.thumb, "image/webp"),
  ]);
  try {
    return await withTenant(ctx.tenantId, async (tx) => {
      const last = await tx.attachment.aggregate({ where: { productId }, _max: { sortOrder: true } });
      const attachment = await tx.attachment.create({
        data: {
          ...keys,
          tenantId: ctx.tenantId,
          productId,
          mimeType: "image/webp",
          sizeBytes: image.full.byteLength,
          width: image.width,
          height: image.height,
          sortOrder: (last._max.sortOrder ?? -1) + 1,
          createdById: ctx.userId,
        },
        select: { id: true, width: true, height: true },
      });
      await tx.product.update({ where: { id: productId }, data: { updatedAt: new Date() }, select: { id: true } });
      return attachment;
    });
  } catch (error) {
    await deleteStoredFiles(Object.values(keys));
    throw error;
  }
}

const scoped = (ctx: RequestContext, productId: string) => ({
  id: productId,
  ...(ctx.categoryScope ? { categoryId: { in: [...ctx.categoryScope] } } : {}),
});

export async function removeAttachment(ctx: RequestContext, id: string) {
  assertCan(ctx, "products.manage");
  const orphans = await withTenant(ctx.tenantId, async (tx) => {
    const attachment = await tx.attachment.findFirst({
      where: { id, product: ctx.categoryScope ? { categoryId: { in: [...ctx.categoryScope] } } : undefined },
      include: { product: { select: { name: true } } },
    });
    if (!attachment) throw notFound("Фото");
    await tx.attachment.delete({ where: { id }, select: { id: true } });
    await audit(tx, ctx, {
      action: "product.photo.delete",
      entityType: "product",
      entityId: attachment.productId,
      summary: `Видалено фото товару «${attachment.product.name}»`,
    });
    const shared = await tx.attachment.findFirst({
      where: { storageKey: attachment.storageKey },
      select: { id: true },
    });
    return shared ? [] : [attachment.storageKey, attachment.thumbKey];
  });
  await deleteStoredFiles(orphans);
  return { ok: true };
}

/** Перше фото стає головним. */
export async function orderAttachments(ctx: RequestContext, productId: string, ids: string[]) {
  assertCan(ctx, "products.manage");
  return withTenant(ctx.tenantId, async (tx) => {
    const existing = await tx.attachment.findMany({
      where: { productId, product: scoped(ctx, productId) },
      select: { id: true },
    });
    if (existing.length !== ids.length || !existing.every((a) => ids.includes(a.id)))
      throw invalid("Список фото змінився. Оновіть сторінку.");
    for (const [sortOrder, id] of ids.entries())
      await tx.attachment.update({ where: { id }, data: { sortOrder }, select: { id: true } });
    return { ok: true };
  });
}

/** Файл віддається лише учаснику організації, якій належить товар. Прямих посилань на сховище немає. */
export async function readAttachment(ctx: RequestContext, id: string, size: "full" | "thumb"): Promise<Response> {
  const attachment = await withTenant(ctx.tenantId, (tx) =>
    tx.attachment.findFirst({
      where: { id, product: ctx.categoryScope ? { categoryId: { in: [...ctx.categoryScope] } } : undefined },
      select: { storageKey: true, thumbKey: true, mimeType: true },
    }),
  );
  if (!attachment) throw notFound("Фото");
  const object = await getObject(size === "thumb" ? attachment.thumbKey : attachment.storageKey);
  if (!object?.body) throw notFound("Фото");
  return new Response(object.body, {
    headers: {
      "content-type": attachment.mimeType,
      "cache-control": "private, max-age=31536000, immutable",
      "content-security-policy": "default-src 'none'",
      "x-content-type-options": "nosniff",
    },
  });
}

/** Невидалений файл не заважає роботі, тому збій сховища тут лише записується в журнал. */
export async function deleteStoredFiles(keys: string[]): Promise<void> {
  const results = await Promise.allSettled(keys.map(deleteObject));
  for (const result of results) {
    if (
      result.status === "rejected" &&
      !(result.reason instanceof AppError && result.reason.code === "NOT_CONFIGURED")
    ) {
      logger.error("Не вдалося видалити файл зі сховища", result.reason);
    }
  }
}
