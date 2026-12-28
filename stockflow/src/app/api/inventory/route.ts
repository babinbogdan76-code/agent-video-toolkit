import { inventoryStartSchema } from "@/lib/schemas/stock";
import { apiRoute } from "@/server/api/route";
import { startInventory } from "@/server/services/inventory";

export const POST = apiRoute(
  {
    permission: "inventory.count",
    body: inventoryStartSchema,
    idempotent: true,
    failureTitle: "початок інвентаризації",
  },
  ({ ctx, body, operationKey }) => startInventory(ctx, body, operationKey),
);
