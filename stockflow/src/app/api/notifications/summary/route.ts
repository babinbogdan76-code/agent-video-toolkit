import { after } from "next/server";
import { apiRoute } from "@/server/api/route";
import { withTenant } from "@/server/db/tenant";
import { dailyJobs } from "@/server/services/maintenance";
import { unreadCount } from "@/server/services/notifications";

/** Кількість непрочитаних. Застосунок питає її час від часу, поки відкритий: це подовжує сеанс і запускає щоденні роботи. */
export const GET = apiRoute({ permission: null }, async ({ ctx }) => {
  after(dailyJobs(ctx));
  return { unread: await withTenant(ctx.tenantId, (tx) => unreadCount(tx, ctx)) };
});
