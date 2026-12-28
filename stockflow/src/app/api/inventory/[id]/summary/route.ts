import { apiRoute } from "@/server/api/route";
import { withTenant } from "@/server/db/tenant";
import { inventorySummary } from "@/server/services/inventory";

export const GET = apiRoute({ permission: "stock.view" }, ({ ctx, params }) => withTenant(ctx.tenantId, (tx) => inventorySummary(tx, ctx, params.id!)));
