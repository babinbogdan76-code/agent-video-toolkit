import { forgotPasswordSchema } from "@/lib/schemas/auth";
import { publicRoute } from "@/server/api/route";
import { LIMITS, forgotPassword } from "@/server/services/accounts";

export const POST = publicRoute({ body: forgotPasswordSchema, rateLimit: LIMITS.forgotIp }, ({ body }) =>
  forgotPassword(body.email),
);
