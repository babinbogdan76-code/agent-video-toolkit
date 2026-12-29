import { apiRoute } from "@/server/api/route";
import { withTenant } from "@/server/db/tenant";
import { assertInventory, inventorySummary } from "@/server/services/inventory";

export const GET = apiRoute({ permission: "stock.view" }, ({ ctx, params }) =>
  withTenant(ctx.tenantId, async (tx) => {
    await assertInventory(tx, ctx, params.id!);
    return inventorySummary(tx, ctx, params.id!);
  }),
);
