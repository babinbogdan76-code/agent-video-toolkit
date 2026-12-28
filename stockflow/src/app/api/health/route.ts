export const dynamic = "force-dynamic";

/** Процес живий і відповідає. Від бази не залежить, тому її збій не змушує перезапускати застосунок. */
export function GET(): Response {
  return Response.json({ status: "ok", version: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? "local" }, { headers: { "cache-control": "no-store" } });
}
