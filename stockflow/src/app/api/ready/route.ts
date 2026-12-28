import { checkReadiness, isReady } from "@/server/readiness";

export const dynamic = "force-dynamic";

/** Стан залежностей просто зараз: чи доступна база і чи застосовано міграції. Для діагностики та зовнішнього нагляду. */
export async function GET(): Promise<Response> {
  const started = performance.now();
  const checks = await checkReadiness();
  // Скільки тривало звертання до бази: кілька мілісекунд, якщо вона поруч, і сотні, якщо в іншому регіоні.
  const databaseMs = Math.round(performance.now() - started);
  const ready = isReady(checks);
  return Response.json(
    { status: ready ? "ready" : "unavailable", checks, databaseMs },
    { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
