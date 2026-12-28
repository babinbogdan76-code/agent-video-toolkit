import type * as React from "react";
import { controlClass } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function Textarea({ className, rows = 3, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      rows={rows}
      className={cn(controlClass, "field-sizing-content h-auto min-h-22 py-2.5 lg:h-auto", className)}
      {...props}
    />
  );
}
