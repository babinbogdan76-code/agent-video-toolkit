"use client";

import { ScanBarcode } from "lucide-react";
import { useRef, useState } from "react";
import { itemName } from "@/components/catalog/catalog-item";
import { findByCode } from "@/components/catalog/product-picker";
import { QuantityStepper } from "@/components/form/quantity-stepper";
import { ScanButton } from "@/components/scanner/scan-button";
import type { ScanStatus } from "@/components/scanner/scanner";
import type { CountState, Counting } from "@/features/inventory/use-counting";
import { showProblem } from "@/hooks/use-action";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { formatQuantity } from "@/lib/format";
import { UNIT_INFO } from "@/lib/units";

const countable = (item: CatalogItem) => ({ id: item.id, name: itemName(item), sku: item.sku, unit: item.unit });

/** Кожне сканування додає одиницю. Якщо однакових багато, достатньо одного сканування і числа в полі. */
export function ScanCountButton({ counting, warehouseId }: { counting: Counting; warehouseId: string }) {
  const [last, setLast] = useState<{ item: CatalogItem; state: CountState } | null>(null);
  const [status, setStatus] = useState<ScanStatus | null>(null);
  const known = useRef(new Map<string, CatalogItem>());

  const scan = async (code: string): Promise<void> => {
    try {
      const item = known.current.get(code) ?? (await findByCode(code, warehouseId));
      if (!item) {
        setLast(null);
        setStatus({ kind: "danger", text: `Товару з кодом ${code} немає в каталозі.`, stamp: Date.now() });
        return;
      }
      known.current.set(code, item);
      if (UNIT_INFO[item.unit].fractional) {
        setLast({ item, state: counting.stateOf(item.id) ?? { expected: item.quantity, counted: null } });
        setStatus({ kind: "success", text: `${itemName(item)}: введіть кількість`, stamp: Date.now() });
        return;
      }
      const state = await counting.count(countable(item), "1", "add");
      setLast(state && { item, state });
      setStatus(
        state
          ? {
              kind: "success",
              text: `${itemName(item)}: ${formatQuantity(state.counted, item.unit)}`,
              stamp: Date.now(),
            }
          : { kind: "danger", text: `Кількість не підтверджено: ${itemName(item)}.`, stamp: Date.now() },
      );
    } catch (error) {
      showProblem(error);
    }
  };

  const correct = (quantity: string): void => {
    if (!last) return;
    setLast({ item: last.item, state: { ...last.state, counted: quantity } });
    setStatus({
      kind: "success",
      text: `${itemName(last.item)}: ${formatQuantity(quantity, last.item.unit)}`,
      stamp: status?.stamp ?? 0,
    });
    void counting.count(countable(last.item), quantity);
  };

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
        last && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">
              За обліком {formatQuantity(last.state.expected, last.item.unit)}
            </span>
            <QuantityStepper
              value={last.state.counted ?? "0"}
              onChange={correct}
              live={false}
              label="Пораховано"
              fractional={UNIT_INFO[last.item.unit].fractional}
            />
          </div>
        )
      }
    >
      <ScanBarcode /> Сканувати
    </ScanButton>
  );
}
