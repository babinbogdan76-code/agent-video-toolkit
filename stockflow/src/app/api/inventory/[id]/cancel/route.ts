import { apiRoute } from "@/server/api/route";
import { cancelInventory } from "@/server/services/inventory";

export const POST = apiRoute({ permission: "inventory.count" }, ({ ctx, params }) => cancelInventory(ctx, params.id!));
