import { z } from "zod";
import { apiRoute } from "@/server/api/route";
import { withTenant } from "@/server/db/tenant";
import { findByBarcode } from "@/server/repositories/catalog";

/** null означає, що такого коду в каталозі немає: каса запропонує додати товар. */
export const GET = apiRoute(
  { permission: "products.view", query: z.object({ warehouse: z.uuid().optional() }) },
  async ({ ctx, params, query }) => ({
    item: await withTenant(ctx.tenantId, (tx) =>
      findByBarcode(tx, ctx, decodeURIComponent(params.code!).slice(0, 100), query.warehouse ?? null),
    ),
  }),
);
