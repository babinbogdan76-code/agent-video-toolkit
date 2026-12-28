import { loginSchema } from "@/lib/schemas/auth";
import { publicRoute } from "@/server/api/route";
import { LIMITS, login } from "@/server/services/accounts";

export const POST = publicRoute(
  { body: loginSchema, rateLimit: LIMITS.loginIp },
  ({ body, request, info, responseHeaders }) => login(body, request, info, responseHeaders),
);
