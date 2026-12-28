import { userRoute } from "@/server/api/route";
import { revokeSession } from "@/server/auth/sessions";

export const DELETE = userRoute({}, ({ ctx, params }) => revokeSession(ctx, params.sessionId!));
