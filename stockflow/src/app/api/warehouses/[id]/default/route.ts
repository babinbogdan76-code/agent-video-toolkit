import { apiRoute } from "@/server/api/route";
import { makeDefaultWarehouse } from "@/server/services/settings";

export const POST = apiRoute({ permission: "settings.manage" }, ({ ctx, params }) =>
  makeDefaultWarehouse(ctx, params.id!),
);
