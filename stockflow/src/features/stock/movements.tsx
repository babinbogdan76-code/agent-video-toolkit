import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  ClipboardCheck,
  type LucideIcon,
  ShoppingBag,
  SlidersHorizontal,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { Split } from "@/components/layout/split";
import { LinkPressed } from "@/components/list/link-pressed";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dec } from "@/lib/decimal";
import { formatMoney, formatQuantity, formatRelative, variantLabel } from "@/lib/format";
import { MOVEMENT_LABELS, type MovementType } from "@/lib/labels";
import type { MovementListItem } from "@/server/repositories/stock";
import { cn } from "@/lib/utils";

const ICONS: Record<MovementType, LucideIcon> = {
  RECEIPT: ArrowDownToLine,
  SALE: ShoppingBag,
  RETURN: Undo2,
  WRITE_OFF: ArrowUpFromLine,
  ADJUSTMENT: SlidersHorizontal,
  TRANSFER: ArrowLeftRight,
  INVENTORY: ClipboardCheck,
};

/** Документ, який спричинив рух. Для повернення це чек, у якому воно показане. */
const documentHref = (item: MovementListItem): string | null => {
  if (!item.reference_id) return null;
  if (item.reference_type === "SALE") return `/sales/${item.reference_id}`;
  if (item.reference_type === "INVENTORY_COUNT") return `/inventory/${item.reference_id}`;
  return null;
};

interface MovementsProps {
  items: MovementListItem[];
  timezone: string;
  /** На сторінці товару його назва зайва. */
  showProduct?: boolean;
  showCosts?: boolean;
  /** Коли склад один, його назва в кожному рядку зайва. */
  showWarehouse?: boolean;
  /** Лише компактний список, без таблиці на комп'ютері. */
  compact?: boolean;
}

const Amount = ({ item, className }: { item: MovementListItem; className?: string }) => {
  const quantity = dec(item.quantity);
  return (
    <span
      className={cn(
        "font-semibold whitespace-nowrap tabular-nums",
        quantity.isPositive() && !quantity.isZero() && "text-success",
        className,
      )}
    >
      {quantity.isZero() ? "переоцінка" : formatQuantity(quantity, item.unit, { sign: true })}
    </span>
  );
};

/** Журнал руху товару: що змінилося, хто це зробив і скільки стало. */
export function Movements({
  items,
  timezone,
  showProduct = true,
  showCosts = false,
  showWarehouse = true,
  compact = false,
}: MovementsProps) {
  return (
    <>
      <ul className={cn("divide-y", !compact && "overflow-hidden rounded-2xl border bg-card lg:hidden")}>
        {items.map((item) => {
          const Icon = ICONS[item.type];
          const label = variantLabel(item);
          const href = documentHref(item);
          const when = formatRelative(item.occurred_at, timezone);
          const content = (
            <>
              <span
                aria-hidden
                className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"
              >
                <Icon className="size-[1.125rem]" />
              </span>
              <Split
                as="span"
                end={
                  <>
                    <Amount item={item} className="block text-sm" />
                    <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
                      стало {formatQuantity(item.quantity_after, item.unit)}
                    </span>
                  </>
                }
              >
                <span className="line-clamp-2 text-sm font-medium break-words">
                  {showProduct
                    ? label
                      ? `${item.product_name}, ${label}`
                      : item.product_name
                    : MOVEMENT_LABELS[item.type]}
                </span>
                {!showProduct && label && <span className="block text-xs">{label}</span>}
                <span className="mt-0.5 block text-xs text-pretty text-muted-foreground">
                  {[
                    showProduct && MOVEMENT_LABELS[item.type],
                    showProduct ? when.toLowerCase() : when,
                    showWarehouse && item.warehouse_name,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
                {item.reason && (
                  <span className="mt-0.5 block text-xs break-words text-muted-foreground">{item.reason}</span>
                )}
              </Split>
            </>
          );
          const layout = "flex items-start gap-3 px-4 py-3";
          return (
            <li key={item.id} className="relative">
              {href ? (
                <Link
                  href={href}
                  prefetch={false}
                  className={cn(
                    layout,
                    "transition-colors hover:bg-accent/60 focus-visible:-outline-offset-2 active:bg-accent",
                  )}
                >
                  {content}
                  <LinkPressed />
                </Link>
              ) : (
                <div className={layout}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
      {!compact && (
        <div className="hidden lg:block">
          <Table>
            <TableHeader>
              <tr>
                <TableHead>Дата</TableHead>
                <TableHead>Операція</TableHead>
                {showProduct && <TableHead>Товар</TableHead>}
                {showWarehouse && <TableHead from="medium">Склад</TableHead>}
                <TableHead numeric>Було</TableHead>
                <TableHead numeric>Зміна</TableHead>
                <TableHead numeric>Стало</TableHead>
                {showCosts && (
                  <TableHead numeric from="medium">
                    Собівартість
                  </TableHead>
                )}
                <TableHead from="wide">Користувач</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const label = variantLabel(item);
                const href = documentHref(item);
                return (
                  <TableRow key={item.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatRelative(item.occurred_at, timezone)}
                    </TableCell>
                    <TableCell>
                      {href ? (
                        <Link
                          href={href}
                          prefetch={false}
                          className="font-medium underline decoration-border underline-offset-4 hover:decoration-foreground"
                        >
                          {MOVEMENT_LABELS[item.type]}
                        </Link>
                      ) : (
                        <span className="font-medium">{MOVEMENT_LABELS[item.type]}</span>
                      )}
                      {item.reason && (
                        <span className="block max-w-56 text-xs text-muted-foreground">{item.reason}</span>
                      )}
                    </TableCell>
                    {showProduct && (
                      <TableCell>
                        <Link
                          href={`/products/${item.product_id}`}
                          prefetch={false}
                          className="font-medium hover:underline"
                        >
                          {item.product_name}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {label ? `${label}, ${item.sku}` : item.sku}
                        </span>
                      </TableCell>
                    )}
                    {showWarehouse && (
                      <TableCell from="medium" className="text-muted-foreground">
                        {item.warehouse_name}
                      </TableCell>
                    )}
                    <TableCell numeric className="text-muted-foreground">
                      {formatQuantity(item.quantity_before)}
                    </TableCell>
                    <TableCell numeric>
                      <Amount item={item} />
                    </TableCell>
                    <TableCell numeric>{formatQuantity(item.quantity_after)}</TableCell>
                    {showCosts && (
                      <TableCell numeric from="medium" className="text-muted-foreground">
                        {item.total_cost ? formatMoney(dec(item.total_cost).abs()) : "–"}
                      </TableCell>
                    )}
                    <TableCell from="wide" className="text-muted-foreground">
                      {item.user_name ?? "Система"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
