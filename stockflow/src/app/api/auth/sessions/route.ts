import { userRoute } from "@/server/api/route";
import { revokeOtherSessions } from "@/server/auth/sessions";

/** Завершує всі сеанси, крім поточного. */
export const DELETE = userRoute({}, async ({ ctx }) => ({ count: await revokeOtherSessions(ctx) }));
