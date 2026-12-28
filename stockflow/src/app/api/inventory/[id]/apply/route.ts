import { apiRoute } from "@/server/api/route";
import { applyInventory } from "@/server/services/inventory";

export const POST = apiRoute(
  { permission: "inventory.approve", idempotent: true, failureTitle: "завершення інвентаризації" },
  ({ ctx, params, operationKey }) => applyInventory(ctx, params.id!, operationKey),
);
