import type * as React from "react";
import { cn } from "@/lib/utils";

/** Таблиці показуються лише на широких екранах. На телефоні ті самі дані подаються списком. */
export function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div data-slot="table-container" className="overflow-x-auto rounded-2xl border bg-card">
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

export const TableHead = ({ className, numeric, ...props }: React.ComponentProps<"th"> & { numeric?: boolean }) => (
  <th
    scope="col"
    className={cn(
      "h-10 px-3 text-left text-xs font-medium whitespace-nowrap text-muted-foreground first:pl-4 last:pr-4",
      numeric && "text-right",
      className,
    )}
    {...props}
  />
);

export const TableCell = ({ className, numeric, ...props }: React.ComponentProps<"td"> & { numeric?: boolean }) => (
  <td
    className={cn(
      "px-3 py-2.5 align-middle first:pl-4 last:pr-4",
      numeric && "text-right whitespace-nowrap tabular-nums",
      className,
    )}
    {...props}
  />
);
