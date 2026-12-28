import { changePasswordSchema } from "@/lib/schemas/auth";
import { userRoute } from "@/server/api/route";
import { changePassword } from "@/server/services/accounts";

export const POST = userRoute({ body: changePasswordSchema }, ({ ctx, body, request, info, responseHeaders }) =>
  changePassword(ctx, body, request, info, responseHeaders),
);
