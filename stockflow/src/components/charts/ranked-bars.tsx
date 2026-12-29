import Link from "next/link";
import type * as React from "react";
import { Split } from "@/components/layout/split";
import { dec, maxDec } from "@/lib/decimal";
import { cn } from "@/lib/utils";

export interface RankedItem {
  id: string;
  href?: string;
  leading?: React.ReactNode;
  name: string;
  /** Довжина смуги. Від'ємне значення показує лише число без смуги. */
  value: string;
  text: React.ReactNode;
  detail?: React.ReactNode;
}

/** Рейтинг: довжина смуги показує величину, а число поруч її називає. Окрема таблиця тут не потрібна. */
export function RankedBars({
  items,
  color = "var(--chart-1)",
  className,
}: {
  items: readonly RankedItem[];
  color?: string;
  className?: string;
}) {
  const longest = maxDec(dec(0), ...items.map((item) => dec(item.value)));
  return (
    <ol className={cn("grid grid-cols-1 gap-1", className)}>
      {items.map((item) => {
        const width = longest.greaterThan(0) ? Math.max(0, dec(item.value).div(longest).times(100).toNumber()) : 0;
        const content = (
          <>
            {item.leading}
            <span className="min-w-0 flex-1">
              <Split
                as="span"
                className="items-baseline"
                end={<span className="text-sm font-semibold whitespace-nowrap tabular-nums">{item.text}</span>}
              >
                <span className="line-clamp-2 text-sm font-medium break-words">{item.name}</span>
              </Split>
              <span className="mt-1.5 flex items-center gap-3">
                <span aria-hidden className="h-2 flex-1">
                  <span
                    className="block h-full min-w-0.5 rounded-r-[4px]"
                    style={{ width: `${width}%`, background: color }}
                  />
                </span>
                {item.detail && (
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{item.detail}</span>
                )}
              </span>
            </span>
          </>
        );
        const layout = "flex min-h-12 items-center gap-3 py-1.5";
        return (
          <li key={item.id}>
            {item.href ? (
              <Link
                href={item.href}
                prefetch={false}
                className={cn(layout, "-mx-2 rounded-xl px-2 transition-colors hover:bg-accent/60 active:bg-accent")}
              >
                {content}
              </Link>
            ) : (
              <div className={layout}>{content}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
