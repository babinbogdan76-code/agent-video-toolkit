import { Split } from "@/components/layout/split";
import { ProductThumb } from "@/components/product-thumb";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { dec } from "@/lib/decimal";
import { formatMoney, formatQuantity, variantLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

export const itemName = (
  item: Pick<CatalogItem, "product_name" | "color" | "size" | "model" | "configuration">,
): string => {
  const label = variantLabel(item);
  return label ? `${item.product_name}, ${label}` : item.product_name;
};

interface CatalogItemContentProps {
  item: CatalogItem;
  price?: "sale" | "purchase" | "none";
  /** Позначка на фото: скільки вже в чеку. */
  badge?: React.ReactNode;
  className?: string;
}

/** Вміст рядка товару в пошуку: фото, назва, артикул, ціна та залишок. */
export function CatalogItemContent({ item, price = "sale", badge, className }: CatalogItemContentProps) {
  const quantity = dec(item.quantity);
  const label = variantLabel(item);
  return (
    <span className={cn("flex w-full min-w-0 items-center gap-3", className)}>
      <span className="relative shrink-0">
        <ProductThumb id={item.thumb_id} className="size-11" />
        {badge && (
          <span className="absolute -top-1.5 -right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-sale px-1.5 text-2xs font-bold text-sale-foreground tabular-nums">
            {badge}
          </span>
        )}
      </span>
      <Split
        as="span"
        className="items-center"
        end={
          <>
            {price === "sale" && (
              <span className="block text-sm font-semibold tabular-nums">
                {formatMoney(item.sale_price, item.sale_currency)}
              </span>
            )}
            {price === "purchase" && item.purchase_price && (
              <span className="block text-sm font-semibold tabular-nums">
                {formatMoney(item.purchase_price, item.purchase_currency)}
              </span>
            )}
            <span
              className={cn(
                "block text-xs tabular-nums",
                quantity.greaterThan(0) ? "text-muted-foreground" : "font-medium text-destructive",
              )}
            >
              {quantity.isZero() ? "немає" : formatQuantity(quantity, item.unit)}
            </span>
          </>
        }
      >
        <span className="line-clamp-2 text-sm font-medium break-words">{item.product_name}</span>
        <span className="block truncate text-xs text-muted-foreground contain-inline-size">
          {label ? `${label}, ${item.sku}` : item.sku}
        </span>
      </Split>
    </span>
  );
}
