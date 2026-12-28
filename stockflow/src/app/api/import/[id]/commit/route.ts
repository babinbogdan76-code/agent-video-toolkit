import { importCommitSchema } from "@/lib/schemas/imports";
import { apiRoute } from "@/server/api/route";
import { commitImport } from "@/server/services/imports";

export const POST = apiRoute(
  { permission: "data.import", body: importCommitSchema, idempotent: true, failureTitle: "імпорт товарів" },
  ({ ctx, params, body, operationKey }) => commitImport(ctx, params.id!, body, operationKey),
);
