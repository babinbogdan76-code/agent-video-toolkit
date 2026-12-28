import { notificationSettingsSchema } from "@/lib/schemas/settings";
import { apiRoute } from "@/server/api/route";
import { updateNotificationSettings } from "@/server/services/settings";

export const PUT = apiRoute({ permission: "settings.manage", body: notificationSettingsSchema }, ({ ctx, body }) =>
  updateNotificationSettings(ctx, body),
);
