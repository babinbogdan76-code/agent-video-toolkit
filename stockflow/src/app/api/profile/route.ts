import { profileSchema } from "@/lib/schemas/settings";
import { userRoute } from "@/server/api/route";
import { updateProfileName } from "@/server/auth/sessions";

export const PUT = userRoute({ body: profileSchema }, ({ ctx, body }) => updateProfileName(ctx.userId, body.name));
