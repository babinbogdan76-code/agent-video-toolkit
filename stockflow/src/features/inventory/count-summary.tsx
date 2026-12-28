import { Fact, Facts } from "@/components/layout/page";
import { dec } from "@/lib/decimal";
import { formatMoney, formatNumber } from "@/lib/format";
import type { InventoryDetails } from "@/server/services/inventory";
import { cn } from "@/lib/utils";

/** Підсумок підрахунку. Для завершеної інвентаризації суми беруться з проведених рухів. */
export function CountSummary({ count }: { count: InventoryDetails }) {
  const { summary } = count;
  const surplus = count.status === "COMPLETED" ? count.surplusValue : summary.surplus_value;
  const shortage = count.status === "COMPLETED" ? count.shortageValue : summary.shortage_value;
  const result = surplus === null || shortage === null ? null : dec(surplus).minus(dec(shortage));
  const units = (value: string): string => `${formatNumber(value, { max: 3 })} од.`;
  return (
    <Facts>
      <Fact label="Пораховано позицій">
        {formatNumber(summary.counted)} із {formatNumber(summary.items)}
      </Fact>
      <Fact label="Збігається з обліком">{formatNumber(summary.counted - summary.different)}</Fact>
      <Fact label="З розбіжностями">{formatNumber(summary.different)}</Fact>
      <Fact label="Нестача" className="border-t pt-2.5">
        {units(summary.shortage_quantity)}
        {shortage !== null && dec(shortage).greaterThan(0) && (
          <span className="block text-destructive">{formatMoney(dec(shortage).negated())}</span>
        )}
      </Fact>
      <Fact label="Надлишок">
        {units(summary.surplus_quantity)}
        {surplus !== null && dec(surplus).greaterThan(0) && (
          <span className="block text-warning">{formatMoney(surplus, "UAH", { sign: true })}</span>
        )}
      </Fact>
      {result && (
        <Fact strong label="Фінансова різниця" hint="За собівартістю товару" className="border-t pt-2.5">
          <span className={cn(result.isNegative() && "text-destructive")}>
            {formatMoney(result, "UAH", { sign: true })}
          </span>
        </Fact>
      )}
    </Facts>
  );
}
