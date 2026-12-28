import { publicRoute } from "@/server/api/route";
import { logout } from "@/server/services/accounts";

export const POST = publicRoute({}, ({ request, responseHeaders }) => logout(request, responseHeaders));
