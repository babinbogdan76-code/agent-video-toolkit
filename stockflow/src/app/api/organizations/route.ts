import { organizationSchema } from "@/lib/schemas/auth";
import { userRoute } from "@/server/api/route";
import { createOrganization, withRegistrationLock } from "@/server/auth/organization";
import { LIMITS } from "@/server/services/accounts";

export const POST = userRoute({ body: organizationSchema, rateLimit: LIMITS.register }, ({ ctx, body }) =>
  withRegistrationLock(async () => ({
    id: await createOrganization({ name: body.name, userId: ctx.userId, sessionId: ctx.sessionId }),
  })),
);
