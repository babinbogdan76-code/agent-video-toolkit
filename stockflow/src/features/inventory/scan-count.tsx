"use client";

import { ScanBarcode } from "lucide-react";
import { useRef, useState } from "react";
import { itemName } from "@/components/catalog/catalog-item";
import { findByCode } from "@/components/catalog/product-picker";
import { QuantityStepper } from "@/components/form/quantity-stepper";
import { ScanButton } from "@/components/scanner/scan-button";
import type { ScanStatus } from "@/components/scanner/scanner";
import type { CountOutcome, Countable, CountingState } from "@/features/inventory/count-queue";
import { showProblem } from "@/hooks/use-action";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { NoResponseError } from "@/lib/api";
import { formatQuantity } from "@/lib/format";
import { UNIT_INFO } from "@/lib/units";

/** Записує кількість товару. null повертає його до непорахованих, а add додає до вже порахованого. */
export type CountItem = (item: Countable, quantity: string | null, mode?: "set" | "add") => Promise<CountOutcome>;

interface ScanCountButtonProps {
  warehouseId: string;
  count: CountItem;
  /** counted undefined: товар на іншій сторінці списку, і скільки його вже пораховано, пристрій не знає. */
  stateOf: (item: CatalogItem, state?: CountingState) => { expected: string; counted: string | null | undefined };
  /** Стан лічби на цю мить, а не на мить останнього малювання. */
  current: () => CountingState;
}

const countable = (item: CatalogItem): Countable => ({ id: item.id, name: itemName(item), unit: item.unit });

/** Кожне сканування додає одиницю. Якщо однакових багато, достатньо одного сканування і числа в полі. */
export function ScanCountButton({ warehouseId, count, stateOf, current }: ScanCountButtonProps) {
  const [last, setLast] = useState<CatalogItem | null>(null);
  const [status, setStatus] = useState<ScanStatus | null>(null);
  const known = useRef(new Map<string, CatalogItem>());

  const report = (item: CatalogItem, outcome: CountOutcome, stamp: number): void => {
    const { counted } = stateOf(item, current());
    const total =
      counted === undefined ? formatQuantity(1, item.unit, { sign: true }) : formatQuantity(counted, item.unit);
    setStatus(
      outcome === "refused"
        ? { kind: "danger", text: `${itemName(item)}: кількість не записано.`, stamp }
        : outcome === "unsaved"
          ? { kind: "warning", text: `${itemName(item)}: ${total}, ще не записано`, stamp }
          : { kind: "success", text: `${itemName(item)}: ${total}`, stamp },
    );
  };

  const scan = async (code: string): Promise<void> => {
    try {
      const item = known.current.get(code) ?? (await findByCode(code, warehouseId));
      if (!item) {
        setLast(null);
        setStatus({ kind: "danger", text: `Товару з кодом ${code} немає в каталозі.`, stamp: Date.now() });
        return;
      }
      known.current.set(code, item);
      setLast(item);
      if (UNIT_INFO[item.unit].fractional) {
        setStatus({ kind: "success", text: `${itemName(item)}: введіть кількість`, stamp: Date.now() });
        return;
      }
      report(item, await count(countable(item), "1", "add"), Date.now());
    } catch (error) {
      if (!(error instanceof NoResponseError)) {
        showProblem(error);
        return;
      }
      setLast(null);
      setStatus({
        kind: "danger",
        text: `Немає зв'язку, тому код ${code} не впізнано. Товар не пораховано.`,
        stamp: Date.now(),
      });
    }
  };

  const state = last && stateOf(last);
  return (
    <ScanButton
      variant="default"
      size="default"
      continuous
      scannerTitle="Підрахунок"
      hint="Кожне сканування додає одну одиницю"
      status={status}
      onCode={(code) => void scan(code)}
      scannerContent={
        last &&
        state && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">
              За обліком {formatQuantity(state.expected, last.unit)}
            </span>
            <QuantityStepper
              value={state.counted ?? "0"}
              onChange={(quantity) =>
                void count(countable(last), quantity).then((outcome) => report(last, outcome, status?.stamp ?? 0))
              }
              live={false}
              label="Пораховано"
              fractional={UNIT_INFO[last.unit].fractional}
            />
          </div>
        )
      }
    >
      <ScanBarcode /> Сканувати
    </ScanButton>
  );
}
