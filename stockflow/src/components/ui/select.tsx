"use client";

import { ChevronDown } from "lucide-react";
import type * as React from "react";
import { controlClass } from "@/components/ui/input";
import { useEarlyInput } from "@/hooks/use-early-input";
import { cn } from "@/lib/utils";

/** Системний список вибору: на iPhone це звичне колесо, на комп'ютері працює пошук за першими літерами. */
export function Select({
  className,
  wrapperClassName,
  children,
  ref,
  ...props
}: React.ComponentProps<"select"> & { wrapperClassName?: string }) {
  return (
    <span data-slot="select" className={cn("relative block w-full", wrapperClassName)}>
      <select
        ref={useEarlyInput(ref, props.value)}
        className={cn(controlClass, "appearance-none truncate pr-10", className)}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </span>
  );
}
