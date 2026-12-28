import { invitationSchema } from "@/lib/schemas/settings";
import { apiRoute } from "@/server/api/route";
import { invite } from "@/server/services/users";

export const POST = apiRoute(
  {
    permission: "users.manage",
    body: invitationSchema,
    rateLimit: { name: "invite:user", limit: 30, windowSeconds: 3600 },
  },
  ({ ctx, body }) => invite(ctx, body),
);
