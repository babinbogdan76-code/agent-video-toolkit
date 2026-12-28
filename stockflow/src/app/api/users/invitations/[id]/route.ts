import { apiRoute } from "@/server/api/route";
import { revokeInvitation } from "@/server/services/users";

export const DELETE = apiRoute({ permission: "users.manage" }, ({ ctx, params }) => revokeInvitation(ctx, params.id!));
