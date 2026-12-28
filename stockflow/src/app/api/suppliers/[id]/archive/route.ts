import { z } from "zod";
import { apiRoute } from "@/server/api/route";
import { setSupplierArchived } from "@/server/services/suppliers";

export const POST = apiRoute(
  { permission: "suppliers.manage", body: z.object({ archived: z.boolean() }) },
  ({ ctx, params, body }) => setSupplierArchived(ctx, params.id!, body.archived),
);
