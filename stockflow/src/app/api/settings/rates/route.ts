import { ratesSchema } from "@/lib/schemas/settings";
import { apiRoute } from "@/server/api/route";
import { updateRates } from "@/server/services/rates";

export const PUT = apiRoute({ permission: "settings.manage", body: ratesSchema }, ({ ctx, body }) =>
  updateRates(ctx, body),
);
