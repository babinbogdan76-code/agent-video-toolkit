import { checkReadiness, startGate } from "@/server/readiness";

export const dynamic = "force-dynamic";

const hasStarted = startGate(() => checkReadiness());

/** Застосунок запустився і відповідає. Цю адресу Railway опитує під час розгортання і далі постійно. */
export async function GET(): Promise<Response> {
  const started = await hasStarted();
  const version = process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? "local";
  return Response.json(
    { status: started ? "ok" : "starting", version },
    { status: started ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
