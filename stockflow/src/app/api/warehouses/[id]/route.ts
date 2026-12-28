import { warehouseSchema } from "@/lib/schemas/stock";
import { apiRoute } from "@/server/api/route";
import { removeWarehouse, updateWarehouse } from "@/server/services/settings";

export const PUT = apiRoute({ permission: "settings.manage", body: warehouseSchema }, ({ ctx, params, body }) =>
  updateWarehouse(ctx, params.id!, body),
);
export const DELETE = apiRoute({ permission: "settings.manage" }, ({ ctx, params }) =>
  removeWarehouse(ctx, params.id!),
);
