import type * as React from "react";
import { cn, wrapLong } from "@/lib/utils";

/**
 * Другорядні стовпці з'являються, коли таблиці вистачає місця: рахується її власна ширина, а не ширина екрана.
 * Без них вона вміщається на планшеті, а головні числа не ховаються за прокручуванням.
 */
const FROM = { medium: "hidden @min-[54rem]:table-cell", wide: "hidden @min-[66rem]:table-cell" };

/** Значення такого стовпця всередині сусіднього: видно, доки власний не вміщається. */
export const BEFORE = { medium: "@min-[54rem]:hidden" };

interface ColumnProps {
  numeric?: boolean;
  from?: keyof typeof FROM;
}

/** Таблиці показуються лише на широких екранах. На телефоні ті самі дані подаються списком. */
export function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div data-slot="table-container" className="@container relative overflow-x-auto rounded-2xl border bg-card">
      <table data-slot="table" className={cn("w-full text-sm", className)} {...props} />
    </div>
  );
}

export const TableHeader = ({ className, ...props }: React.ComponentProps<"thead">) => (
  <thead className={cn("border-b bg-accent/60", className)} {...props} />
);

export const TableBody = ({ className, ...props }: React.ComponentProps<"tbody">) => (
  <tbody className={cn("divide-y", className)} {...props} />
);

export const TableFooter = ({ className, ...props }: React.ComponentProps<"tfoot">) => (
  <tfoot className={cn("border-t bg-accent/60 font-semibold", className)} {...props} />
);

export const TableRow = ({ className, ...props }: React.ComponentProps<"tr">) => (
  <tr
    className={cn("transition-colors data-[selected=true]:bg-accent [tbody_&]:hover:bg-accent/60", className)}
    {...props}
  />
);

export const TableHead = ({ className, numeric, from, ...props }: React.ComponentProps<"th"> & ColumnProps) => (
  <th
    scope="col"
    className={cn(
      "h-10 px-2 text-left text-xs font-medium whitespace-nowrap text-muted-foreground first:pl-4 last:pr-4 @min-[54rem]:px-3",
      numeric && "text-right",
      from && FROM[from],
      className,
    )}
    {...props}
  />
);

/*
 * wrap-normal: стовпець буває завширшки рівно з найдовше слово, і тоді загальний дозвіл рвати слова на межі рядка
 * спрацював би через соту частку пікселя. Назву зовсім без пробілів переносить wrapLong.
 */
export const TableCell = ({ className, numeric, from, ...props }: React.ComponentProps<"td"> & ColumnProps) => (
  <td
    className={cn(
      "px-2 py-2.5 align-middle wrap-normal first:pl-4 last:pr-4 @min-[54rem]:px-3",
      numeric && "text-right whitespace-nowrap tabular-nums",
      from && FROM[from],
      className,
    )}
    {...props}
  />
);

/**
 * Стовпець із підписом, який вводить людина: категорія витрат, ім'я працівника, артикул. Короткий лишається в одному
 * рядку, довгий переноситься і займає не більше 12rem, тому таблиця не виходить за екран.
 */
export const CellText = ({ children }: { children: string | null }) =>
  children && (
    <span
      className={
        children.length > 22 ? cn("inline-block max-w-48 min-w-28 align-top", wrapLong(children)) : "whitespace-nowrap"
      }
    >
      {children}
    </span>
  );
