import { apiRoute } from "@/server/api/route";
import { cancelPurchase } from "@/server/services/purchases";

export const POST = apiRoute({ permission: "purchases.manage" }, ({ ctx, params }) => cancelPurchase(ctx, params.id!));
