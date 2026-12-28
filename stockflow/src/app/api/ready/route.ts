import { checkReadiness } from "@/server/readiness";

export const dynamic = "force-dynamic";

/** Готовність приймати користувачів: база доступна, міграції застосовано. Railway перевіряє цю адресу перед перемиканням версії. */
export async function GET(): Promise<Response> {
  const checks = await checkReadiness();
  const ready = Object.values(checks).every((state) => state === "ok");
  return Response.json({ status: ready ? "ready" : "unavailable", checks }, { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } });
}
