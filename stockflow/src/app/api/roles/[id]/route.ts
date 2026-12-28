import { rolePermissionsSchema } from "@/lib/schemas/settings";
import { apiRoute } from "@/server/api/route";
import { updateRolePermissions } from "@/server/services/users";

export const PUT = apiRoute({ permission: "users.manage", body: rolePermissionsSchema }, ({ ctx, params, body }) =>
  updateRolePermissions(ctx, params.id!, body),
);
