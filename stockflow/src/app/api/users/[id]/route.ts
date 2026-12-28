import { memberSchema } from "@/lib/schemas/settings";
import { apiRoute } from "@/server/api/route";
import { updateMember } from "@/server/services/users";

export const PUT = apiRoute({ permission: "users.manage", body: memberSchema }, ({ ctx, params, body }) =>
  updateMember(ctx, params.id!, body),
);
