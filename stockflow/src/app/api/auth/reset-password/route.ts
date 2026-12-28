import { resetPasswordSchema } from "@/lib/schemas/auth";
import { publicRoute } from "@/server/api/route";
import { LIMITS, resetPassword } from "@/server/services/accounts";

export const POST = publicRoute({ body: resetPasswordSchema, rateLimit: LIMITS.reset }, ({ body }) =>
  resetPassword(body),
);
