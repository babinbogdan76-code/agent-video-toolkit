import { checkReadiness, isReady } from "@/server/readiness";

export const dynamic = "force-dynamic";

/** Стан залежностей просто зараз: чи доступна база і чи застосовано міграції. Для діагностики та зовнішнього нагляду. */
export async function GET(): Promise<Response> {
  const checks = await checkReadiness();
  const ready = isReady(checks);
  return Response.json(
    { status: ready ? "ready" : "unavailable", checks },
    { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
