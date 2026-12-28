import { importPreviewSchema } from "@/lib/schemas/imports";
import { apiRoute } from "@/server/api/route";
import { previewImport } from "@/server/services/imports";

export const POST = apiRoute({ permission: "data.import", body: importPreviewSchema }, ({ ctx, params, body }) =>
  previewImport(ctx, params.id!, body),
);
