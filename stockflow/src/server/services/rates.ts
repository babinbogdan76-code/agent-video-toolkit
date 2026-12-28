import "server-only";
import type { z } from "zod";
import { dec } from "@/lib/decimal";
import type { RateTable } from "@/lib/domain/currency";
import type { ratesSchema } from "@/lib/schemas/settings";
import { audit, diffFields } from "@/server/audit";
import type { RequestContext } from "@/server/auth/context";
import { type Tx, withTenant } from "@/server/db/tenant";

/** Курси до базової валюти. Базова валюта завжди має курс 1. */
export async function loadRates(tx: Tx, ctx: Pick<RequestContext, "tenantId" | "settings">): Promise<RateTable> {
  const rows = await tx.exchangeRate.findMany({ select: { currency: true, rate: true } });
  const table: RateTable = Object.fromEntries(rows.map((row) => [row.currency, dec(row.rate).toFixed()]));
  table[ctx.settings.baseCurrency] = 1;
  return table;
}

export async function updateRates(ctx: RequestContext, input: z.output<typeof ratesSchema>) {
  return withTenant(ctx.tenantId, async (tx) => {
    const before = await loadRates(tx, ctx);
    for (const currency of ["USD", "EUR", "CNY"] as const) {
      const rate = input[currency];
      // Порожнє поле лишає попередній курс: видалення курсу зробило б непрочитними ціни в цій валюті.
      if (rate === null) continue;
      await tx.exchangeRate.upsert({
        where: { tenantId_currency: { tenantId: ctx.tenantId, currency } },
        create: { tenantId: ctx.tenantId, currency, rate, updatedById: ctx.userId },
        update: { rate, updatedById: ctx.userId },
      });
    }
    const after = await loadRates(tx, ctx);
    const changes = diffFields(before as Record<string, unknown>, after as Record<string, unknown>);
    if (changes) {
      await audit(tx, ctx, {
        action: "settings.rates",
        entityType: "settings",
        entityId: ctx.tenantId,
        summary: "Оновлено курси валют",
        changes,
      });
    }
    return { ok: true };
  });
}
