import type { LucideIcon } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  /** На сторінці, яка складається лише з цього повідомлення, назва є її головним заголовком. */
  heading?: boolean;
}

/** Порожній стан пояснює, чому тут нічого немає, і пропонує наступний крок. */
export function EmptyState({ icon: Icon, title, description, children, className, heading = false }: EmptyStateProps) {
  const Title = heading ? "h1" : "p";
  return (
    <div className={cn("flex flex-col items-center px-6 py-12 text-center", className)}>
      {Icon && <Icon aria-hidden className="mb-4 size-9 text-muted-foreground" strokeWidth={1.5} />}
      <Title className="text-base font-semibold text-balance">{title}</Title>
      {description && <p className="mt-1 max-w-sm text-sm text-pretty text-muted-foreground">{description}</p>}
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}
