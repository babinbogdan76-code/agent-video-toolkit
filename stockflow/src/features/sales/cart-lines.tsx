"use client";

import { Percent, X } from "lucide-react";
import { useState } from "react";
import { itemName } from "@/components/catalog/catalog-item";
import { QuantityStepper } from "@/components/form/quantity-stepper";
import { Split } from "@/components/layout/split";
import { Button } from "@/components/ui/button";
import type { CartLine, CartTotals } from "@/features/sales/cart";
import { DiscountEditor } from "@/features/sales/discount-editor";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { dec } from "@/lib/decimal";
import { formatMoney, formatQuantity, variantLabel } from "@/lib/format";
import { typedNumber } from "@/lib/schemas/common";
import { UNIT_INFO } from "@/lib/units";

export interface StockCheck {
  /** Свіжі залишки на вибраному складі. */
  items: ReadonlyMap<string, CatalogItem>;
  loading: boolean;
  allowNegative: boolean;
}

/** Причина, чому рядок не можна провести. Остаточно залишок перевіряє сервер. */
export function lineProblem(line: CartLine, stock: StockCheck): string | null {
  const quantity = typedNumber(line.quantity);
  if (!quantity || quantity.isZero()) return "Вкажіть кількість";
  const fresh = stock.items.get(line.item.id);
  if (!fresh) return stock.loading || stock.items.size === 0 ? null : "Цього товару вже немає в каталозі";
  if (stock.allowNegative || quantity.lessThanOrEqualTo(fresh.quantity)) return null;
  return dec(fresh.quantity).greaterThan(0)
    ? `На складі лише ${formatQuantity(fresh.quantity, line.item.unit)}`
    : "Немає на цьому складі";
}

interface CartLinesProps {
  lines: readonly CartLine[];
  totals: CartTotals;
  stock: StockCheck;
  canDiscount: boolean;
  onChange: (id: string, patch: Partial<Pick<CartLine, "quantity" | "discount">>) => void;
  onRemove: (id: string) => void;
}

export function CartLines({ lines, totals, stock, canDiscount, onChange, onRemove }: CartLinesProps) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <ul className="divide-y">
      {lines.map((line, index) => {
        const { item } = line;
        const price = totals.prices[index];
        const priced = totals.cart?.lines[index];
        const problem = lineProblem(line, stock);
        const name = itemName(item);
        return (
          <li key={item.id} className="@container py-3.5 first:pt-0">
            <Split
              end={
                <p className="tabular-nums">
                  <span className="block font-semibold">
                    {priced ? formatMoney(priced.gross.minus(priced.itemDiscount)) : "–"}
                  </span>
                  {priced?.itemDiscount.greaterThan(0) && (
                    <s className="block text-xs text-muted-foreground">
                      <span className="sr-only">Без знижки </span>
                      {formatMoney(priced.gross)}
                    </s>
                  )}
                </p>
              }
            >
              <p className="text-sm font-medium break-words">{item.product_name}</p>
              <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                {[variantLabel(item), price && `${formatMoney(price)} за ${UNIT_INFO[item.unit].short}`]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            </Split>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <QuantityStepper
                value={line.quantity}
                onChange={(quantity) => (dec(quantity).isZero() ? onRemove(item.id) : onChange(item.id, { quantity }))}
                label={`Кількість: ${name}`}
                fractional={UNIT_INFO[item.unit].fractional}
                invalid={Boolean(problem)}
              />
              {canDiscount && !line.discount && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  aria-label={`Знижка на ${name}`}
                  onClick={() => {
                    setEditing(item.id);
                    onChange(item.id, { discount: { type: "PERCENT", value: "" } });
                  }}
                >
                  <Percent /> <span className="@max-[19rem]:hidden">Знижка</span>
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Прибрати ${name}`}
                onClick={() => onRemove(item.id)}
                className="-mr-3 ml-auto text-muted-foreground lg:-mr-2"
              >
                <X />
              </Button>
            </div>
            {line.discount && canDiscount && (
              <DiscountEditor
                value={line.discount}
                onChange={(discount) => onChange(item.id, { discount })}
                label={`Знижка на ${name}`}
                autoFocus={editing === item.id}
                className="mt-2"
              />
            )}
            {problem && (
              <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">
                {problem}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
