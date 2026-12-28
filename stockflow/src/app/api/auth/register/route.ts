import { registerSchema } from "@/lib/schemas/auth";
import { publicRoute } from "@/server/api/route";
import { LIMITS, register } from "@/server/services/accounts";

export const POST = publicRoute(
  { body: registerSchema, rateLimit: LIMITS.register },
  ({ body, request, info, responseHeaders }) => register(body, request, info, responseHeaders),
);
