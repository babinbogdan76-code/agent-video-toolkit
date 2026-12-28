import type * as React from "react";
import { cn } from "@/lib/utils";

export const Skeleton = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div data-slot="skeleton" aria-hidden className={cn("animate-pulse rounded-lg bg-muted", className)} {...props} />
);
