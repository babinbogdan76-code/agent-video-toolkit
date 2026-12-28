import { apiRoute } from "@/server/api/route";
import { placePurchase } from "@/server/services/purchases";

export const POST = apiRoute({ permission: "purchases.manage" }, ({ ctx, params }) => placePurchase(ctx, params.id!));
