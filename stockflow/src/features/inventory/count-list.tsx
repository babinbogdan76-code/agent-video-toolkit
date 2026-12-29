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
import { type CountState, type Countable, type CountingState, countedOf } from "@/features/inventory/count-queue";
import { useCounting } from "@/features/inventory/counting";
import { Difference } from "@/features/inventory/difference";
import { type CountItem, ScanCountButton } from "@/features/inventory/scan-count";
import { UnsavedCounts } from "@/features/inventory/unsaved-counts";
import { dec } from "@/lib/decimal";
import { formatMoney, formatQuantity, inputNumber, variantLabel } from "@/lib/format";
import { selectOnFocus } from "@/lib/select-on-focus";
import { UNIT_INFO } from "@/lib/units";
import { cn, wrapLong } from "@/lib/utils";
import type { InventoryItemRow } from "@/server/services/inventory";

const nameOf = (item: InventoryItemRow): string => [item.product_name, variantLabel(item)].filter(Boolean).join(", ");
const detailOf = (item: InventoryItemRow): string => [item.sku, item.storage_location].filter(Boolean).join(", ");
const countable = (item: InventoryItemRow): Countable => ({ id: item.variant_id, name: nameOf(item), unit: item.unit });

/** writing: число ще йде на сервер. unsaved: воно лише на цьому пристрої. */
type CountStatus = "saved" | "writing" | "unsaved";
type RowState = CountState & { status: CountStatus };

/** Поруч із підсумком таблиця вузька: мініатюра зникає, а вартість переходить під різницю, як на телефоні. */
const BESIDE_SUMMARY = { hidden: "@max-[40rem]:hidden", shown: "hidden @max-[40rem]:block" };

interface CountListProps {
  countId: string;
  warehouseId: string;
  items: InventoryItemRow[];
  /** Триває підрахунок, і людина має право рахувати. */
  editable: boolean;
}

export function CountList({ countId, warehouseId, items, editable }: CountListProps) {
  const counting = useCounting();
  const showCosts = useSession().can("costs.view");
  const [editing, setEditing] = useState<InventoryItemRow | null>(null);
  const [shown, setShown] = useState({ items, at: 0 });
  // Прийшли свіжі дані: відповіді сервера, старші за запит на них, уже враховано.
  if (shown.items !== items) setShown({ items, at: counting.refreshedAt });

  /** Відповідь сервера, новіша за дані сторінки, або самі ці дані. undefined: товар на іншій сторінці списку. */
  const recordedOf = (id: string, { results }: CountingState): CountState | undefined => {
    const answer = results.get(id);
    if (answer && answer.at > shown.at) return answer;
    const row = items.find((item) => item.variant_id === id);
    return row && { expected: row.expected_quantity, counted: row.counted_quantity };
  };
  const countedNow = (id: string, state: CountingState): string | null | undefined => {
    const recorded = recordedOf(id, state)?.counted;
    const operation = state.pending.findLast(({ item }) => item.id === id);
    return operation ? countedOf(operation, recorded) : recorded;
  };
  const stateOf = (item: InventoryItemRow): RowState => {
    // Історія показує лише записане: про решту каже окреме повідомлення над нею.
    if (!editable) return { expected: item.expected_quantity, counted: item.counted_quantity, status: "saved" };
    const id = item.variant_id;
    return {
      expected: recordedOf(id, counting)?.expected ?? item.expected_quantity,
      counted: countedNow(id, counting) ?? null,
      status: !counting.pending.some((operation) => operation.item.id === id)
        ? "saved"
        : counting.writing.includes(id)
          ? "writing"
          : "unsaved",
    };
  };
  const count: CountItem = (item, quantity, mode = "set") => {
    const before = countedNow(item.id, counting.current());
    return counting.count({ item, mode, quantity, before: mode === "set" ? (before ?? null) : before });
  };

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
                count={count}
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
                  {showCosts && (
                    <TableHead numeric className={BESIDE_SUMMARY.hidden}>
                      Вартість
                    </TableHead>
                  )}
                </tr>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const state = stateOf(item);
                  return (
                    <TableRow key={item.variant_id}>
                      <TableCell className="min-w-44">
                        <span className="flex items-center gap-3">
                          <ProductThumb id={item.thumb_id} alt="" className={cn("size-9", BESIDE_SUMMARY.hidden)} />
                          <span className="min-w-0">
                            <span className={cn("block font-medium", wrapLong(nameOf(item)))}>{nameOf(item)}</span>
                            <span className={cn("block text-xs text-muted-foreground", wrapLong(detailOf(item)))}>
                              {detailOf(item)}
                            </span>
                          </span>
                        </span>
                      </TableCell>
                      <TableCell numeric>{formatQuantity(state.expected, item.unit)}</TableCell>
                      <TableCell numeric>
                        {editable ? (
                          <CountCell key={state.counted ?? "none"} item={item} state={state} count={count} />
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
                          <>
                            <Difference expected={state.expected} counted={state.counted} unit={item.unit} />
                            {showCosts && (
                              <span className={cn("text-xs text-muted-foreground", BESIDE_SUMMARY.shown)}>
                                {costOf(item, state)}
                              </span>
                            )}
                          </>
                        )}
                      </TableCell>
                      {showCosts && (
                        <TableCell numeric className={BESIDE_SUMMARY.hidden}>
                          {costOf(item, state)}
                        </TableCell>
                      )}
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
          {counting.pending.some(({ item }) => !counting.writing.includes(item.id)) ? (
            <Button variant="outline" disabled>
              Підсумок
            </Button>
          ) : (
            <Button asChild variant="outline">
              <Link href={`/inventory/${countId}/review`}>Підсумок</Link>
            </Button>
          )}
          <ScanCountButton
            warehouseId={warehouseId}
            count={count}
            stateOf={(item, state = counting) => ({
              expected: recordedOf(item.id, state)?.expected ?? item.quantity,
              counted: countedNow(item.id, state),
            })}
            current={counting.current}
          />
          <UnsavedCounts />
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
            void count(countable(editing), quantity);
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

const Unsaved = () => <span className="block text-xs font-medium text-warning">не записано</span>;

function CountRow({
  item,
  state,
  count,
  editable,
  showCosts,
  onEdit,
}: {
  item: InventoryItemRow;
  state: RowState;
  count: CountItem;
  editable: boolean;
  showCosts: boolean;
  onEdit: () => void;
}) {
  const writing = state.status === "writing";
  const expected = formatQuantity(state.expected, item.unit);
  const content = (
    <>
      <ProductThumb id={item.thumb_id} alt="" className="size-11" />
      <Split
        as="span"
        className="items-center"
        end={
          state.counted === null ? (
            state.status === "unsaved" && <Unsaved />
          ) : (
            <>
              <span className="flex items-center justify-end gap-1.5 font-semibold whitespace-nowrap tabular-nums">
                {writing && <Spinner className="size-3.5" label="Записується" />}
                {formatQuantity(state.counted, item.unit)}
              </span>
              <Difference expected={state.expected} counted={state.counted} unit={item.unit} />
              {state.status === "unsaved" ? (
                <Unsaved />
              ) : (
                showCosts &&
                !dec(state.counted).equals(dec(state.expected)) && (
                  <span className="block text-xs text-muted-foreground tabular-nums">{costOf(item, state)}</span>
                )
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
            disabled={writing}
            aria-label={`${nameOf(item)}: збігається з обліком, ${expected}`}
            onClick={() => void count(countable(item), dec(state.expected).toFixed())}
          >
            {writing ? <Spinner /> : <Check />}
          </Button>
        </span>
      )}
    </li>
  );
}

/** Поле в таблиці: число й Enter переводять до наступного товару, тож рахувати можна без миші. */
function CountCell({ item, state, count }: { item: InventoryItemRow; state: RowState; count: CountItem }) {
  const initial = state.counted === null ? "" : inputNumber(state.counted);
  const [text, setText] = useState(initial);
  const commit = (): void => {
    if (text.trim() === initial) return;
    if (text.trim() === "") {
      void count(countable(item), null);
      return;
    }
    const parsed = parseCount(text, item.unit);
    if ("error" in parsed) {
      toast.error(`${nameOf(item)}. ${parsed.error}.`);
      setText(initial);
    } else void count(countable(item), parsed.value);
  };
  return (
    <span className="grid justify-items-end gap-1">
      <span className="flex items-center gap-1.5">
        {state.status === "writing" && <Spinner className="size-4" label="Записується" />}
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
      {state.status === "unsaved" && <Unsaved />}
    </span>
  );
}
