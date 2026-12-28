import { supplierSchema } from "@/lib/schemas/catalog";
import { apiRoute } from "@/server/api/route";
import { deleteSupplier, updateSupplier } from "@/server/services/suppliers";

export const PUT = apiRoute({ permission: "suppliers.manage", body: supplierSchema }, ({ ctx, params, body }) =>
  updateSupplier(ctx, params.id!, body),
);
export const DELETE = apiRoute({ permission: "suppliers.manage" }, ({ ctx, params }) =>
  deleteSupplier(ctx, params.id!),
);
