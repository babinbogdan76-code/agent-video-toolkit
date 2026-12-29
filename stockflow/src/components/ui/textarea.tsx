"use client";

import type * as React from "react";
import { controlClass } from "@/components/ui/input";
import { useEarlyInput } from "@/hooks/use-early-input";
import { cn } from "@/lib/utils";

export function Textarea({ className, rows = 3, ref, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      ref={useEarlyInput(ref, props.value)}
      data-slot="textarea"
      rows={rows}
      className={cn(controlClass, "field-sizing-content h-auto min-h-22 py-2.5 lg:h-auto", className)}
      {...props}
    />
  );
}
