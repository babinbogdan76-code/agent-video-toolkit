"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { SubmitBar } from "@/components/form/submit-bar";
import { Rows } from "@/components/layout/page";
import { Split } from "@/components/layout/split";
import { ProductThumb } from "@/components/product-thumb";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CountDialog, parseCount } from "@/features/inventory/count-dialog";
import { Difference } from "@/features/inventory/difference";
import { ScanCountButton } from "@/features/inventory/scan-count";
import { type CountState, type Countable, type Counting, useCounting } from "@/features/inventory/use-counting";
import { dec } from "@/lib/decimal";
import { formatMoney, formatQuantity, inputNumber, variantLabel } from "@/lib/format";
import { selectOnFocus } from "@/lib/select-on-focus";
import { UNIT_INFO } from "@/lib/units";
import type { InventoryItemRow } from "@/server/services/inventory";

const nameOf = (item: InventoryItemRow): string => [item.product_name, variantLabel(item)].filter(Boolean).join(", ");
const detailOf = (item: InventoryItemRow): string => [item.sku, item.storage_location].filter(Boolean).join(", ");
const countable = (item: InventoryItemRow): Countable => ({
  id: item.variant_id,
  name: nameOf(item),
  sku: item.sku,
  unit: item.unit,
});

interface CountListProps {
  countId: string;
  warehouseId: string;
  items: InventoryItemRow[];
  /** Триває підрахунок, і людина має право рахувати. */
  editable: boolean;
}

export function CountList({ countId, warehouseId, items, editable }: CountListProps) {
  const counting = useCounting(countId, items);
  const showCosts = useSession().can("costs.view");
  const [editing, setEditing] = useState<InventoryItemRow | null>(null);
  const stateOf = (item: InventoryItemRow): CountState =>
    counting.stateOf(item.variant_id) ?? { expected: item.expected_quantity, counted: item.counted_quantity };

  return (
    <>
      {items.length > 0 && (
        <>
          <Rows className="lg:hidden">
            {items.map((item) => (
              <CountRow
                key={item.variant_id}
                item={item}
                state={stateOf(item)}
                counting={counting}
                editable={editable}
                showCosts={showCosts}
                onEdit={() => setEditing(item)}
              />
            ))}
          </Rows>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead className="w-full">Товар</TableHead>
                  <TableHead numeric>За обліком</TableHead>
                  <TableHead numeric>Фактично</TableHead>
                  <TableHead numeric>Різниця</TableHead>
                  {showCosts && <TableHead numeric>Вартість</TableHead>}
                </tr>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const state = stateOf(item);
                  return (
                    <TableRow key={item.variant_id}>
                      <TableCell className="min-w-44">
                        <span className="flex items-center gap-3">
                          <ProductThumb id={item.thumb_id} alt="" className="size-9" />
                          <span className="min-w-0">
                            <span className="block font-medium">{nameOf(item)}</span>
                            <span className="block text-xs text-muted-foreground">{detailOf(item)}</span>
                          </span>
                        </span>
                      </TableCell>
                      <TableCell numeric>{formatQuantity(state.expected, item.unit)}</TableCell>
                      <TableCell numeric>
                        {editable ? (
                          <CountCell key={state.counted ?? "none"} item={item} state={state} counting={counting} />
                        ) : state.counted === null ? (
                          "–"
                        ) : (
                          formatQuantity(state.counted, item.unit)
                        )}
                      </TableCell>
                      <TableCell numeric>
                        {state.counted === null ? (
                          "–"
                        ) : (
                          <Difference expected={state.expected} counted={state.counted} unit={item.unit} />
                        )}
                      </TableCell>
                      {showCosts && <TableCell numeric>{costOf(item, state)}</TableCell>}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </>
      )}
      {editable && (
        <SubmitBar>
          <Button asChild variant="outline">
            <Link href={`/inventory/${countId}/review`}>Підсумок</Link>
          </Button>
          <ScanCountButton counting={counting} warehouseId={warehouseId} />
        </SubmitBar>
      )}
      {editing && (
        <CountDialog
          name={nameOf(editing)}
          detail={detailOf(editing)}
          unit={editing.unit}
          state={stateOf(editing)}
          onClose={() => setEditing(null)}
          onSave={(quantity) => {
            void counting.count(countable(editing), quantity);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

/** Вартість рахує сервер. Доки сторінка не оновилася після зміни, старе число було б неправдою. */
function costOf(item: InventoryItemRow, state: CountState): string {
  if (state.counted === null) return "–";
  const fresh = item.counted_quantity !== null && dec(item.counted_quantity).equals(dec(state.counted));
  return fresh && item.difference_cost !== null ? formatMoney(item.difference_cost, "UAH", { sign: true }) : "…";
}

function CountRow({
  item,
  state,
  counting,
  editable,
  showCosts,
  onEdit,
}: {
  item: InventoryItemRow;
  state: CountState;
  counting: Counting;
  editable: boolean;
  showCosts: boolean;
  onEdit: () => void;
}) {
  const saving = counting.isSaving(item.variant_id);
  const expected = formatQuantity(state.expected, item.unit);
  const content = (
    <>
      <ProductThumb id={item.thumb_id} alt="" className="size-11" />
      <Split
        as="span"
        className="items-center"
        end={
          state.counted !== null && (
            <>
              <span className="block font-semibold whitespace-nowrap tabular-nums">
                {formatQuantity(state.counted, item.unit)}
              </span>
              <Difference expected={state.expected} counted={state.counted} unit={item.unit} />
              {showCosts && !dec(state.counted).equals(dec(state.expected)) && (
                <span className="block text-xs text-muted-foreground tabular-nums">{costOf(item, state)}</span>
              )}
            </>
          )
        }
      >
        <span className="line-clamp-2 font-medium break-words">{nameOf(item)}</span>
        <span className="block text-xs text-muted-foreground">{detailOf(item)}</span>
        <span className="block text-xs">За обліком {expected}</span>
      </Split>
    </>
  );
  if (!editable) return <li className="flex items-center gap-3 px-4 py-3">{content}</li>;
  return (
    <li className="flex items-center">
      <button
        type="button"
        onClick={onEdit}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left transition-colors last:pr-4 active:bg-accent"
      >
        {content}
      </button>
      {state.counted === null && (
        <span className="shrink-0 px-3">
          <Button
            variant="outline"
            size="icon"
            disabled={saving}
            aria-label={`${nameOf(item)}: збігається з обліком, ${expected}`}
            onClick={() => void counting.count(countable(item), dec(state.expected).toFixed())}
          >
            {saving ? <Spinner /> : <Check />}
          </Button>
        </span>
      )}
    </li>
  );
}

/** Поле в таблиці: число й Enter переводять до наступного товару, тож рахувати можна без миші. */
function CountCell({ item, state, counting }: { item: InventoryItemRow; state: CountState; counting: Counting }) {
  const initial = state.counted === null ? "" : inputNumber(state.counted);
  const [text, setText] = useState(initial);
  const commit = (): void => {
    if (text.trim() === initial) return;
    if (text.trim() === "") {
      void counting.count(countable(item), null);
      return;
    }
    const parsed = parseCount(text, item.unit);
    if ("error" in parsed) {
      toast.error(`${nameOf(item)}. ${parsed.error}.`);
      setText(initial);
    } else void counting.count(countable(item), parsed.value);
  };
  return (
    <span className="flex items-center justify-end gap-1.5">
      {counting.isSaving(item.variant_id) && <Spinner className="size-4" />}
      <Input
        data-count-input
        inputMode={UNIT_INFO[item.unit].fractional ? "decimal" : "numeric"}
        autoComplete="off"
        aria-label={`Фактична кількість: ${nameOf(item)}`}
        placeholder="–"
        value={text}
        className="h-9 w-24 text-right tabular-nums"
        onFocus={selectOnFocus}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          const inputs = [...document.querySelectorAll<HTMLInputElement>("[data-count-input]")];
          const next = inputs[inputs.indexOf(event.currentTarget) + 1];
          if (next) next.focus();
          else event.currentTarget.blur();
        }}
      />
    </span>
  );
}
