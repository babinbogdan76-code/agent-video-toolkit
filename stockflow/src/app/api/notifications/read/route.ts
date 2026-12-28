import { z } from "zod";
import { apiRoute } from "@/server/api/route";
import { markRead } from "@/server/services/notifications";

export const POST = apiRoute(
  { permission: null, body: z.object({ ids: z.union([z.literal("all"), z.array(z.uuid()).min(1).max(100)]) }) },
  ({ ctx, body }) => markRead(ctx, body.ids),
);
