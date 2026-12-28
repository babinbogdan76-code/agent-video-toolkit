import { z } from "zod";
import { page } from "@/lib/schemas/common";
import { apiRoute } from "@/server/api/route";
import { listNotifications } from "@/server/services/notifications";

export const GET = apiRoute(
  { permission: null, query: z.object({ page, filter: z.enum(["all", "unread", "active"]).catch("all") }) },
  ({ ctx, query }) => listNotifications(ctx, query.page, query.filter),
);
