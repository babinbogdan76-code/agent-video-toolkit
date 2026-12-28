import { z } from "zod";
import { apiRoute } from "@/server/api/route";
import { withTenant } from "@/server/db/tenant";
import { catalogByIds } from "@/server/repositories/catalog";

/** Свіжі ціни та залишки для кошика, відновленого з пам'яті пристрою. */
export const POST = apiRoute(
  { permission: "products.view", body: z.object({ ids: z.array(z.uuid()).max(300), warehouse: z.uuid().nullish() }) },
  ({ ctx, body }) => withTenant(ctx.tenantId, (tx) => catalogByIds(tx, ctx, body.ids, body.warehouse ?? null)),
);
