import { IMPORT_MAX_BYTES } from "@/lib/file-limits";
import { apiRoute, readLimited } from "@/server/api/route";
import { uploadImport } from "@/server/services/imports";

/** Тіло запиту є самим файлом, його назва передається в заголовку X-File-Name. */
export const POST = apiRoute(
  {
    permission: "data.import",
    rateLimit: { name: "import:user", limit: 30, windowSeconds: 600 },
    failureTitle: "завантаження файлу імпорту",
  },
  async ({ ctx, request }) =>
    uploadImport(ctx, await readLimited(request, IMPORT_MAX_BYTES), fileName(request.headers.get("x-file-name"))),
);

function fileName(header: string | null): string {
  try {
    return (
      decodeURIComponent(header ?? "")
        .replace(/[\u0000-\u001f\\/]/g, "")
        .slice(0, 200) || "файл"
    );
  } catch {
    return "файл";
  }
}
