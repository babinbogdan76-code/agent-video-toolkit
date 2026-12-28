import Link from "next/link";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export const pillRow =
  "-mx-4 flex gap-1.5 overflow-x-auto px-4 py-0.5 scrollbar-none sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:px-0";

export const pillClass = (active: boolean): string =>
  cn(
    "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-sm font-medium whitespace-nowrap transition-colors lg:h-9",
    active ? "bg-primary text-primary-foreground" : "border border-input bg-card text-foreground hover:bg-accent",
  );

/** Вибір одного стану списку. Кількість праворуч показує, чи варто туди заходити. */
export function LinkPills({
  label,
  items,
  className,
}: {
  label: string;
  items: { key: string; label: string; href: string; count?: number; active: boolean }[];
  className?: string;
}) {
  return (
    <nav aria-label={label} className={cn(pillRow, className)}>
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          replace
          scroll={false}
          prefetch={false}
          aria-current={item.active ? "true" : undefined}
          className={pillClass(item.active)}
        >
          {item.label}
          {item.count !== undefined && (
            <span className={cn("tabular-nums", item.active ? "opacity-75" : "text-muted-foreground")}>
              {formatNumber(item.count)}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
