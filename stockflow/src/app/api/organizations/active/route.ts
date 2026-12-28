import { z } from "zod";
import { userRoute } from "@/server/api/route";
import { switchOrganization } from "@/server/auth/sessions";

export const POST = userRoute({ body: z.object({ id: z.uuid() }) }, ({ ctx, body }) =>
  switchOrganization(ctx, body.id),
);
