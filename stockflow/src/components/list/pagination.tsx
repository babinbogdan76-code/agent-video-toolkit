import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";

interface PaginationProps {
  pathname: string;
  params: Record<string, string | undefined>;
  page: number;
  pageSize: number;
  total: number;
}

export const withParams = (pathname: string, params: Record<string, string | number | null | undefined>): string => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
  const text = query.toString();
  return text ? `${pathname}?${text}` : pathname;
};

export function Pagination({ pathname, params, page, pageSize, total }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages === 1) return null;
  const from = (page - 1) * pageSize + 1;
  const link = (target: number, label: string, icon: React.ReactNode, enabled: boolean) =>
    enabled ? (
      <Button asChild variant="outline" size="icon">
        <Link
          href={withParams(pathname, { ...params, page: target === 1 ? null : target })}
          aria-label={label}
          prefetch={false}
        >
          {icon}
        </Link>
      </Button>
    ) : (
      <Button variant="outline" size="icon" disabled aria-label={label}>
        {icon}
      </Button>
    );
  return (
    <nav aria-label="Сторінки" className="mt-4 flex items-center justify-between gap-3 px-1">
      <p className="text-xs text-muted-foreground tabular-nums">
        {total >= from
          ? `${formatNumber(from)}–${formatNumber(Math.min(total, page * pageSize))} із ${formatNumber(total)}`
          : `Усього ${formatNumber(total)}`}
      </p>
      <div className="flex items-center gap-2">
        {link(Math.min(page - 1, pages), "Попередня сторінка", <ChevronLeft />, page > 1)}
        <span className="min-w-14 text-center text-xs tabular-nums">
          {page} з {pages}
        </span>
        {link(page + 1, "Наступна сторінка", <ChevronRight />, page < pages)}
      </div>
    </nav>
  );
}
