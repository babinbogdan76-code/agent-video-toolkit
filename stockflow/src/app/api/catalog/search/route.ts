import { catalogSearchSchema } from "@/lib/schemas/catalog";
import { apiRoute } from "@/server/api/route";
import { withTenant } from "@/server/db/tenant";
import { popularItems, searchCatalog } from "@/server/repositories/catalog";

/** Порожній запит повертає найходовіші товари: каса показує їх одразу. */
export const GET = apiRoute({ permission: "products.view", query: catalogSearchSchema }, ({ ctx, query }) =>
  withTenant(ctx.tenantId, (tx) =>
    query.q
      ? searchCatalog(tx, ctx, query.q, query.warehouse ?? null, query.limit)
      : popularItems(tx, ctx, query.warehouse ?? null, query.limit),
  ),
);
