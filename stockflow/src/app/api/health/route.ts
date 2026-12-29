import { checkReadiness, startGate } from "@/server/readiness";
import { appVersion } from "@/server/version";

export const dynamic = "force-dynamic";

const hasStarted = startGate(() => checkReadiness());

/** Застосунок запустився і відповідає. Цю адресу Railway опитує під час розгортання і далі постійно. */
export async function GET(): Promise<Response> {
  const started = await hasStarted();
  return Response.json(
    { status: started ? "ok" : "starting", version: appVersion() },
    { status: started ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
