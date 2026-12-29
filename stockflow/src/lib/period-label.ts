import { formatRange } from "@/lib/format";
import type { Period } from "@/lib/period";

/** З чим порівнюються показники: людина має бачити, що незавершений день звіряється з такою самою частиною іншого. */
export function comparisonLabel(period: Pick<Period, "key" | "previous">, timezone: string): string {
  if (period.key === "today") return "Порівняно з учорашнім днем до цього ж часу";
  if (period.key === "yesterday") return "Порівняно з позавчорашнім днем";
  return `Порівняно з ${period.previous.from === period.previous.to ? "днем" : "періодом"} ${formatRange(period.previous.from, period.previous.to, timezone)}`;
}
