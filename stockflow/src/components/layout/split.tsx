import type * as React from "react";
import { cn } from "@/lib/utils";

interface SplitProps {
  /** Сума або кількість праворуч. */
  end?: React.ReactNode;
  /** Усередині посилання чи кнопки дозволено лише рядкові елементи. */
  as?: "div" | "span";
  className?: string;
  children: React.ReactNode;
}

/**
 * Назва з поясненням ліворуч, сума праворуч. Коли поруч вони не вміщаються, сума переходить під назву:
 * ні слово, ні число не рвуться навіть на найвужчому телефоні.
 */
export function Split({ end, as: Tag = "div", className, children }: SplitProps) {
  return (
    <Tag className={cn("flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-1", className)}>
      <Tag className="flex-word text-left">{children}</Tag>
      {end !== undefined && end !== null && end !== false && <Tag className="ml-auto text-right">{end}</Tag>}
    </Tag>
  );
}
