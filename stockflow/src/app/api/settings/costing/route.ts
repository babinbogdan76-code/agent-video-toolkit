import { costingMethodSchema } from "@/lib/schemas/settings";
import { apiRoute } from "@/server/api/route";
import { switchCostingMethod } from "@/server/services/settings";

export const POST = apiRoute(
  { permission: "settings.manage", body: costingMethodSchema, failureTitle: "зміна методу собівартості" },
  ({ ctx, body }) => switchCostingMethod(ctx, body.method),
);
