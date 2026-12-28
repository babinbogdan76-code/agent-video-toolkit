import { warehouseSchema } from "@/lib/schemas/stock";
import { apiRoute } from "@/server/api/route";
import { createWarehouse } from "@/server/services/settings";

export const POST = apiRoute({ permission: "settings.manage", body: warehouseSchema }, ({ ctx, body }) =>
  createWarehouse(ctx, body),
);
