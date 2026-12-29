"use client";

import {
  Archive,
  ArchiveRestore,
  Ellipsis,
  FolderTree,
  ListChecks,
  Percent,
  Trash2,
  TriangleAlert,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { POST } from "@/app/api/products/bulk/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { ResponsiveDialog } from "@/components/feedback/responsive-dialog";
import { Field } from "@/components/form/field";
import { NumberInput } from "@/components/form/fields";
import { Split } from "@/components/layout/split";
import { LinkPressed } from "@/components/list/link-pressed";
import { ProductThumb } from "@/components/product-thumb";
import { useSession } from "@/components/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StockLevel } from "@/features/products/stock-level";
import { type ActionOptions, useAction } from "@/hooks/use-action";
import { dec } from "@/lib/decimal";
import { PRODUCTS_FORMS, VARIANTS_FORMS, formatCount, formatMoney } from "@/lib/format";
import type { ProductListItem } from "@/server/repositories/catalog";
import { cn, wrapLong } from "@/lib/utils";

interface Option {
  id: string;
  name: string;
}

interface ProductListProps {
  items: ProductListItem[];
  total: number;
  categories: Option[];
  suppliers: Option[];
  archived: boolean;
}

type Dialog = "archive" | "restore" | "delete" | "category" | "supplier" | "price" | "minStock";

const priceOf = (item: ProductListItem): string => {
  const low = formatMoney(item.price_min, item.sale_currency);
  return dec(item.price_min).equals(item.price_max) ? low : `від ${low}`;
};

/** Каталог: картки на телефоні, таблиця на комп'ютері, вибір кількох товарів для масових дій. */
export function ProductList({ items, total, categories, suppliers, archived }: ProductListProps) {
  const { can } = useSession();
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const manage = can("products.manage");
  const showCosts = can("costs.view");

  // Після зміни фільтра або сторінки вибір стосується лише видимих товарів.
  const visible = new Set(items.map((item) => item.id));
  const chosen = [...selected].filter((id) => visible.has(id));
  const all = chosen.length === items.length && items.length > 0;
  const toggle = (id: string): void => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };
  const stop = (): void => {
    setSelected(new Set());
    setSelecting(false);
  };
  const done = (): void => {
    setDialog(null);
    stop();
  };

  return (
    <>
      <div className="mb-1 flex min-h-9 items-center justify-between gap-3 px-1">
        {selecting ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSelected(all ? new Set() : visible)}
            className="-ml-3 lg:hidden"
          >
            {all ? "Зняти всі" : "Обрати всі"}
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">{formatCount(total, PRODUCTS_FORMS)}</p>
        )}
        {manage && (
          <Button
            variant="ghost"
            size="sm"
            onClick={selecting ? stop : () => setSelecting(true)}
            className={cn("-mr-3 lg:hidden", !selecting && "text-muted-foreground")}
          >
            {selecting ? (
              "Готово"
            ) : (
              <>
                <ListChecks /> Обрати кілька
              </>
            )}
          </Button>
        )}
      </div>

      <ul className="divide-y overflow-hidden rounded-2xl border bg-card lg:hidden">
        {items.map((item) => {
          const content = (
            <>
              <ProductThumb id={item.thumb_id} />
              <Split
                as="span"
                className="items-center"
                end={
                  <>
                    <span className="block font-semibold tabular-nums">{priceOf(item)}</span>
                    <StockLevel
                      quantity={item.quantity}
                      unit={item.unit}
                      low={item.low_count > 0}
                      className="mt-0.5 text-xs"
                    />
                  </>
                }
              >
                <span className="line-clamp-2 font-medium break-words">{item.name}</span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground contain-inline-size">
                  {item.variant_count > 1 ? formatCount(item.variant_count, VARIANTS_FORMS) : item.sku}
                </span>
              </Split>
            </>
          );
          const layout =
            "flex w-full items-center gap-3 px-3.5 py-2.5 transition-colors active:bg-accent focus-visible:-outline-offset-2";
          return (
            <li key={item.id} className="relative">
              {selecting ? (
                <label className={cn(layout, "cursor-pointer", chosen.includes(item.id) && "bg-accent")}>
                  <Checkbox
                    checked={chosen.includes(item.id)}
                    onCheckedChange={() => toggle(item.id)}
                    aria-label={`Обрати «${item.name}»`}
                  />
                  {content}
                </label>
              ) : (
                <Link href={`/products/${item.id}`} prefetch={false} className={layout}>
                  {content}
                  <LinkPressed />
                </Link>
              )}
            </li>
          );
        })}
      </ul>

      <div className="hidden lg:block">
        <Table>
          <TableHeader>
            <tr>
              {manage && (
                <TableHead className="w-10">
                  <Checkbox
                    checked={all ? true : chosen.length > 0 ? "indeterminate" : false}
                    onCheckedChange={() => setSelected(all ? new Set() : visible)}
                    aria-label="Обрати всі товари на сторінці"
                  />
                </TableHead>
              )}
              <TableHead>Товар</TableHead>
              <TableHead>Категорія</TableHead>
              <TableHead numeric>Ціна</TableHead>
              {showCosts && (
                <TableHead numeric from="medium">
                  Закупівля
                </TableHead>
              )}
              <TableHead numeric>Залишок</TableHead>
              {showCosts && <TableHead numeric>Вартість залишку</TableHead>}
            </tr>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id} data-selected={chosen.includes(item.id)}>
                {manage && (
                  <TableCell>
                    <Checkbox
                      checked={chosen.includes(item.id)}
                      onCheckedChange={() => toggle(item.id)}
                      aria-label={`Обрати «${item.name}»`}
                    />
                  </TableCell>
                )}
                <TableCell className="min-w-44">
                  <Link href={`/products/${item.id}`} prefetch={false} className="flex items-center gap-3 rounded-lg">
                    <ProductThumb id={item.thumb_id} className="size-10" />
                    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="min-w-0">
                        <span className={cn("line-clamp-2 font-medium", wrapLong(item.name))}>{item.name}</span>
                        <span className={cn("block text-xs text-muted-foreground", wrapLong(item.sku))}>
                          {item.sku}
                          {item.variant_count > 1 && ` та ще ${formatCount(item.variant_count - 1, VARIANTS_FORMS)}`}
                        </span>
                      </span>
                      {item.low_count > 0 && dec(item.quantity).greaterThan(0) && (
                        <Badge variant="warning">
                          <TriangleAlert /> Закінчується
                        </Badge>
                      )}
                    </span>
                  </Link>
                </TableCell>
                <TableCell className="text-muted-foreground">{item.category_name ?? "Без категорії"}</TableCell>
                <TableCell numeric className="font-semibold">
                  {priceOf(item)}
                </TableCell>
                {showCosts && (
                  <TableCell numeric from="medium" className="text-muted-foreground">
                    {item.purchase_price ? formatMoney(item.purchase_price, item.purchase_currency) : "—"}
                  </TableCell>
                )}
                <TableCell numeric>
                  <StockLevel quantity={item.quantity} unit={item.unit} low={item.low_count > 0} />
                </TableCell>
                {showCosts && (
                  <TableCell numeric>{item.stock_cost ? formatMoney(item.stock_cost, "UAH") : "—"}</TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {chosen.length > 0 && (
        <div className="fixed inset-x-3 bottom-[calc(var(--nav)+env(safe-area-inset-bottom)+0.75rem)] z-30 mx-auto flex max-w-xl items-center gap-2 rounded-2xl bg-primary p-2 pl-4 text-primary-foreground shadow-xl lg:bottom-6 lg:left-64">
          <span className="min-w-0 flex-1 truncate text-sm font-medium" aria-live="polite">
            Обрано {formatCount(chosen.length, PRODUCTS_FORMS)}
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary">
                <Ellipsis /> Дії
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top">
              <DropdownMenuItem onSelect={() => setDialog("category")}>
                <FolderTree /> Змінити категорію
              </DropdownMenuItem>
              {can("suppliers.view") && (
                <DropdownMenuItem onSelect={() => setDialog("supplier")}>
                  <Users /> Змінити постачальника
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => setDialog("price")}>
                <Percent /> Змінити ціну на відсоток
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog("minStock")}>
                <TriangleAlert /> Мінімальний залишок
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {archived ? (
                <DropdownMenuItem onSelect={() => setDialog("restore")}>
                  <ArchiveRestore /> Повернути з архіву
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => setDialog("archive")}>
                  <Archive /> Перенести в архів
                </DropdownMenuItem>
              )}
              {can("products.delete") && (
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
                  <Trash2 /> Видалити
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Скасувати вибір"
            onClick={stop}
            className="text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground"
          >
            <X />
          </Button>
        </div>
      )}
      {dialog && (
        <BulkDialog
          kind={dialog}
          ids={chosen}
          categories={categories}
          suppliers={suppliers}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
    </>
  );
}

const confirmCopy = (kind: "archive" | "restore" | "delete", one: boolean) =>
  ({
    archive: {
      title: "Перенести в архів?",
      description: `${one ? "Товар зникне" : "Товари зникнуть"} з каталогу та продажу, а історія збережеться.`,
      confirmLabel: "Перенести",
      success: one ? "Товар в архіві" : "Товари в архіві",
    },
    restore: {
      title: "Повернути з архіву?",
      description: `${one ? "Товар знову з'явиться" : "Товари знову з'являться"} в каталозі та продажу.`,
      confirmLabel: "Повернути",
      success: one ? "Товар повернуто в каталог" : "Товари повернуто в каталог",
    },
    delete: {
      title: one ? "Видалити товар назавжди?" : "Видалити товари назавжди?",
      description:
        "Видалити можна лише товар, за яким не було жодної операції. Інакше перенесіть його в архів: історія збережеться.",
      confirmLabel: "Видалити",
      success: one ? "Товар видалено" : "Товари видалено",
      destructive: true,
    },
  })[kind];

interface BulkDialogProps {
  kind: Dialog;
  ids: string[];
  categories: Option[];
  suppliers: Option[];
  onClose: () => void;
  onDone: () => void;
}

export function BulkDialog({ kind, ids, categories, suppliers, onClose, onDone }: BulkDialogProps) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const options: ActionOptions<typeof POST> = {
    success: "Зміни збережено",
    onSuccess: onDone,
    onProblem: (problem) => (setError(problem.message), problem.status === 422),
  };
  const action = useAction<typeof POST>("POST", "/api/products/bulk", options);

  if (kind === "archive" || kind === "restore" || kind === "delete") {
    return (
      <ConfirmAction<typeof POST>
        {...confirmCopy(kind, ids.length === 1)}
        open
        onOpenChange={(open) => !open && onClose()}
        method="POST"
        url="/api/products/bulk"
        body={{ action: kind, ids }}
        onSuccess={onDone}
      />
    );
  }
  const count = formatCount(ids.length, PRODUCTS_FORMS);
  const copy = {
    category: { title: "Змінити категорію", label: "Нова категорія" },
    supplier: { title: "Змінити постачальника", label: "Новий постачальник" },
    price: {
      title: "Змінити ціну продажу",
      label: "На скільки відсотків",
      hint: "Наприклад, 10 підвищить ціни на 10 %, а -5 знизить на 5 %. Результат округлюється до копійок.",
    },
    minStock: {
      title: "Мінімальний залишок",
      label: "Нове значення для кожного варіанта",
      hint: "Застосунок попередить, коли товару стане стільки або менше.",
    },
  }[kind];
  const submit = (): void => {
    setError(undefined);
    if (kind === "category") void action.run({ action: kind, ids, categoryId: value });
    else if (kind === "supplier") void action.run({ action: kind, ids, supplierId: value });
    else if (kind === "price") void action.run({ action: kind, ids, percent: value });
    else void action.run({ action: kind, ids, minStock: value });
  };
  const list = kind === "category" ? categories : suppliers;

  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => !open && !action.pending && onClose()}
      title={copy.title}
      description={`Буде змінено ${count}.`}
      footer={
        <Button pending={action.pending} onClick={submit}>
          Застосувати
        </Button>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field label={copy.label} hint={"hint" in copy ? copy.hint : undefined} error={error}>
          {(control) =>
            kind === "category" || kind === "supplier" ? (
              <Select {...control} value={value} onChange={(event) => setValue(event.target.value)}>
                <option value="">{kind === "category" ? "Без категорії" : "Не вказано"}</option>
                {list.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </Select>
            ) : (
              // Від'ємне число неможливо ввести на цифровій клавіатурі iPhone, тому для відсотка вона звичайна.
              <NumberInput
                {...control}
                inputMode={kind === "price" ? "text" : "decimal"}
                suffix={kind === "price" ? "%" : undefined}
                value={value}
                onChange={(event) => setValue(event.target.value)}
                autoFocus
              />
            )
          }
        </Field>
      </form>
    </ResponsiveDialog>
  );
}
