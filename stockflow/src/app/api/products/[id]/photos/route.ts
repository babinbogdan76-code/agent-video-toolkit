import { attachmentOrderSchema } from "@/lib/schemas/catalog";
import { apiRoute, readLimited } from "@/server/api/route";
import { addAttachment, orderAttachments } from "@/server/services/attachments";

const MAX_BYTES = 12_000_000;

/** Тіло запиту є самим файлом. Тип перевіряється за вмістом, а не за назвою. */
export const POST = apiRoute(
  {
    permission: "products.manage",
    rateLimit: { name: "photo:user", limit: 200, windowSeconds: 600 },
    failureTitle: "завантаження фото",
  },
  async ({ ctx, params, request }) => addAttachment(ctx, params.id!, await readLimited(request, MAX_BYTES)),
);

export const PATCH = apiRoute({ permission: "products.manage", body: attachmentOrderSchema }, ({ ctx, params, body }) =>
  orderAttachments(ctx, params.id!, body.ids),
);
