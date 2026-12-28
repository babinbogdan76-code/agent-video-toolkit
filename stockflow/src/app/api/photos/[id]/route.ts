import { z } from "zod";
import { apiRoute } from "@/server/api/route";
import { readAttachment, removeAttachment } from "@/server/services/attachments";

export const GET = apiRoute(
  { permission: "products.view", query: z.object({ size: z.enum(["full", "thumb"]).catch("full") }) },
  ({ ctx, params, query }) => readAttachment(ctx, params.id!, query.size),
);

export const DELETE = apiRoute({ permission: "products.manage" }, ({ ctx, params }) =>
  removeAttachment(ctx, params.id!),
);
