import { EXPORT_DATASETS, exportQuerySchema } from "@/lib/schemas/exports";
import { apiRoute } from "@/server/api/route";
import { notFound } from "@/server/errors";
import { exportDataset } from "@/server/services/exports";

export const GET = apiRoute(
  {
    permission: "data.export",
    query: exportQuerySchema,
    rateLimit: { name: "export:user", limit: 40, windowSeconds: 600 },
    failureTitle: "експорт",
  },
  async ({ ctx, params, query }) => {
    const dataset = EXPORT_DATASETS.find((item) => item.key === params.dataset);
    if (!dataset) throw notFound("Набір даних");
    return exportDataset(ctx, dataset.key, query);
  },
);
