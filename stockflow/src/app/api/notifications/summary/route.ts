import { apiRoute } from "@/server/api/route";
import { withTenant } from "@/server/db/tenant";
import { unreadCount } from "@/server/services/notifications";

/** Кількість непрочитаних. Застосунок питає її час від часу, поки відкритий, і цим самим подовжує сеанс. */
export const GET = apiRoute({ permission: null }, async ({ ctx }) => ({ unread: await withTenant(ctx.tenantId, (tx) => unreadCount(tx, ctx)) }));
