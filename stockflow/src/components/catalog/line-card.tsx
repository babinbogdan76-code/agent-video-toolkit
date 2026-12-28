import { X } from "lucide-react";
import { itemName } from "@/components/catalog/catalog-item";
import { ProductThumb } from "@/components/product-thumb";
import type { CatalogItem } from "@/hooks/use-catalog-search";
import { variantLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

interface LineCardProps {
  item: CatalogItem;
  /** Пояснення під назвою, наприклад залишок. */
  note?: React.ReactNode;
  onRemove?: () => void;
  error?: string;
  className?: string;
  children?: React.ReactNode;
}

/** Рядок документа: товар зверху, поля для кількості та ціни під ним. */
export function LineCard({ item, note, onRemove, error, className, children }: LineCardProps) {
  const label = variantLabel(item);
  return (
    <li className={cn("px-4 py-3.5", className)}>
      <div className="flex items-start gap-3">
        <ProductThumb id={item.thumb_id} className="size-11" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium break-words">{item.product_name}</p>
          <p className="text-xs text-muted-foreground">{label ? `${label}, ${item.sku}` : item.sku}</p>
          {note && <div className="mt-0.5 text-xs text-muted-foreground">{note}</div>}
        </div>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Прибрати «${itemName(item)}»`}
            className="-mt-1.5 -mr-2.5 grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-[1.125rem]" />
          </button>
        )}
      </div>
      {children && <div className="mt-3 flex flex-wrap items-end gap-3">{children}</div>}
      {error && (
        <p role="alert" className="mt-2 text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </li>
  );
}
