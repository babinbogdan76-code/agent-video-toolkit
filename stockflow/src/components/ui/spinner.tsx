import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export const Spinner = ({ className, label = "Завантаження" }: { className?: string; label?: string }) => (
  <LoaderCircle role="status" aria-label={label} className={cn("size-[1.125rem] animate-spin", className)} />
);
