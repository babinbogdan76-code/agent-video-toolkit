import { apiRoute } from "@/server/api/route";
import { createMemberResetLink } from "@/server/services/users";

export const POST = apiRoute(
  { permission: "users.manage", rateLimit: { name: "reset-link:user", limit: 20, windowSeconds: 3600 } },
  ({ ctx, params }) => createMemberResetLink(ctx, params.id!),
);
