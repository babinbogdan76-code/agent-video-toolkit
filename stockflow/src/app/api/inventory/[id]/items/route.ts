import { inventoryCountSchema, inventoryItemsSchema } from "@/lib/schemas/stock";
import { apiRoute } from "@/server/api/route";
import { withTenant } from "@/server/db/tenant";
import { assertInventory, countItem, listInventoryItems } from "@/server/services/inventory";

export const GET = apiRoute({ permission: "stock.view", query: inventoryItemsSchema }, ({ ctx, params, query }) =>
  withTenant(ctx.tenantId, async (tx) => {
    await assertInventory(tx, ctx, params.id!);
    return listInventoryItems(tx, ctx, params.id!, query);
  }),
);

export const POST = apiRoute(
  { permission: "inventory.count", body: inventoryCountSchema, idempotent: true, failureTitle: "підрахунок товару" },
  ({ ctx, params, body, operationKey }) => countItem(ctx, params.id!, body, operationKey),
);
