import { apiRoute } from "@/server/api/route";
import { importTemplate } from "@/server/services/exports";

export const GET = apiRoute({ permission: "data.import" }, ({ ctx }) => importTemplate(ctx));
