import { apiRoute } from "@/server/api/route";
import { checkIntegrity, rebuildBalances } from "@/server/services/settings";

export const GET = apiRoute({ permission: "settings.manage" }, ({ ctx }) => checkIntegrity(ctx));

/** Відновлює залишки з журналу рухів. */
export const POST = apiRoute({ permission: "settings.manage", failureTitle: "відновлення залишків" }, ({ ctx }) =>
  rebuildBalances(ctx),
);
