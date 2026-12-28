import { after } from "next/server";
import { apiRoute } from "@/server/api/route";
import { createBackup, requestBackup } from "@/server/backup/backups";

const LIMIT = { name: "backup:user", limit: 10, windowSeconds: 3600 };

/** Ручна резервна копія. Відповідь приходить одразу, а стан копіювання показує сторінка налаштувань. */
export const POST = apiRoute(
  { permission: "settings.manage", rateLimit: LIMIT, failureTitle: "резервна копія" },
  async ({ ctx }) => {
    const id = await requestBackup(ctx);
    after(() => createBackup(id));
    return { id };
  },
);
