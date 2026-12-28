import { organizationSettingsSchema } from "@/lib/schemas/settings";
import { apiRoute } from "@/server/api/route";
import { updateOrganization } from "@/server/services/settings";

export const PUT = apiRoute({ permission: "settings.manage", body: organizationSettingsSchema }, ({ ctx, body }) =>
  updateOrganization(ctx, body),
);
