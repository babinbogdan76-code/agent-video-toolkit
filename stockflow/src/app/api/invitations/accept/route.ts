import { acceptInvitationSchema } from "@/lib/schemas/auth";
import { publicRoute } from "@/server/api/route";
import { LIMITS, acceptInvitation } from "@/server/services/accounts";

export const POST = publicRoute(
  { body: acceptInvitationSchema, rateLimit: LIMITS.invitation },
  ({ ctx, body, request, info, responseHeaders }) => acceptInvitation(body, ctx, request, info, responseHeaders),
);
