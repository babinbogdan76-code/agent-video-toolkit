"use client";

import type * as React from "react";
import { useEarlyInput } from "@/hooks/use-early-input";
import { cn } from "@/lib/utils";

/** 16 px на телефоні: з меншим шрифтом iPhone збільшує сторінку під час введення. */
export const controlClass =
  "h-11 w-full min-w-0 rounded-xl border border-input bg-card px-3.5 text-base text-ellipsis text-foreground transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-1 focus-visible:-outline-offset-1 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:outline-destructive lg:h-10 lg:text-sm";

export function Input({ className, type = "text", ref, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      ref={useEarlyInput(ref, props.value)}
      type={type}
      data-slot="input"
      className={cn(controlClass, "read-only:bg-muted", className)}
      {...props}
    />
  );
}
