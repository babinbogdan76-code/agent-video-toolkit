import { supplierSchema } from "@/lib/schemas/catalog";
import { apiRoute } from "@/server/api/route";
import { createSupplier } from "@/server/services/suppliers";

export const POST = apiRoute({ permission: "suppliers.manage", body: supplierSchema }, ({ ctx, body }) =>
  createSupplier(ctx, body),
);
