import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { LinkPressed } from "@/components/list/link-pressed";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: React.ReactNode;
  back?: { href: string; label: string };
  actions?: React.ReactNode;
  /** Рядок під заголовком: пошук, фільтри, статус. На телефоні лишається на екрані під час прокручування. */
  children?: React.ReactNode;
}

export function PageHeader({ title, back, actions, children }: PageHeaderProps) {
  return (
    <header className="sticky top-0 z-30 -mx-4 mb-4 bg-background/94 px-4 pt-[env(safe-area-inset-top)] pb-1 backdrop-blur-md sm:-mx-6 sm:px-6 lg:static lg:mx-0 lg:mb-5 lg:bg-transparent lg:px-0 lg:pb-0 lg:backdrop-blur-none">
      <div className="flex min-h-14 items-center gap-2 lg:min-h-11 lg:gap-3">
        {back && (
          <Button asChild variant="ghost" size="icon" className="-ml-3 lg:-ml-2">
            <Link href={back.href} aria-label={`Назад: ${back.label}`}>
              <ChevronLeft className="size-6" />
            </Link>
          </Button>
        )}
        <h1 className="line-clamp-2 min-w-0 flex-1 text-xl leading-[1.15] font-display break-words lg:text-2xl">
          {title}
        </h1>
        {actions && <div className="flex shrink-0 items-center gap-1.5 lg:gap-2">{actions}</div>}
      </div>
      {children && <div className="pb-2 lg:mt-4 lg:pb-0">{children}</div>}
    </header>
  );
}

interface SectionProps {
  title?: React.ReactNode;
  /** Пояснення під заголовком. */
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
  /** Без власних відступів: вміст сам керує краями (списки, таблиці). */
  flush?: boolean;
  id?: string;
}

/** Згрупований блок: заголовок зовні, вміст на картці. */
export function Section({ title, description, actions, className, children, flush, id }: SectionProps) {
  return (
    <section id={id} className={cn("min-w-0", className)}>
      {(title || actions) && (
        <div className="mb-2 flex min-h-9 items-center justify-between gap-3 px-1">
          <div className="min-w-0">
            {title && <h2 className="text-base font-semibold">{title}</h2>}
            {description && <p className="text-xs text-muted-foreground">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className={cn("rounded-2xl border bg-card", flush ? "overflow-hidden" : "p-4")}>{children}</div>
    </section>
  );
}

/** Пари «назва і значення»: реквізити документа, склад суми. */
export const Facts = ({ className, ...props }: React.ComponentProps<"dl">) => (
  <dl className={cn("grid gap-2.5", className)} {...props} />
);

export function Fact({
  label,
  children,
  strong,
  hint,
  className,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  strong?: boolean;
  hint?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4", strong && "font-semibold", className)}>
      <dt className={cn("min-w-0 flex-1", !strong && "text-muted-foreground")}>
        {label}
        {hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}
      </dt>
      <dd className="max-w-[65%] shrink-0 text-right break-words tabular-nums">{children}</dd>
    </div>
  );
}

/** Список карток для телефона. */
export const Rows = ({ className, ...props }: React.ComponentProps<"ul">) => (
  <ul className={cn("divide-y overflow-hidden rounded-2xl border bg-card", className)} {...props} />
);

interface RowProps {
  href?: string;
  leading?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  value?: React.ReactNode;
  detail?: React.ReactNode;
  chevron?: boolean;
  /** Для короткого меню: заготовка сторінки завантажується наперед і з'являється одразу після дотику. */
  prefetch?: boolean;
  className?: string;
  children?: React.ReactNode;
}

/** Рядок списку: зображення, назва з поясненням, значення праворуч. З адресою весь рядок є посиланням. */
export function Row({
  href,
  leading,
  title,
  subtitle,
  value,
  detail,
  chevron = false,
  prefetch = false,
  className,
  children,
}: RowProps) {
  const content = (
    <>
      {leading}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 font-medium break-words">{title}</span>
        {subtitle && <span className="mt-0.5 block text-xs text-muted-foreground">{subtitle}</span>}
      </span>
      {(value !== undefined || detail) && (
        <span className="shrink-0 text-right">
          {value !== undefined && <span className="block font-semibold whitespace-nowrap tabular-nums">{value}</span>}
          {detail && <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>}
        </span>
      )}
      {chevron && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
    </>
  );
  const layout = cn("flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left", className);
  return (
    <li className="relative">
      {href ? (
        <Link
          href={href}
          prefetch={prefetch ? "auto" : false}
          className={cn(
            layout,
            "transition-colors hover:bg-accent/60 focus-visible:-outline-offset-2 active:bg-accent",
          )}
        >
          {content}
          <LinkPressed />
        </Link>
      ) : (
        <div className={layout}>{content}</div>
      )}
      {children}
    </li>
  );
}

/** Дві колонки на широкому екрані: основний вміст і бічна довідка. */
export const Columns = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div className={cn("grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]", className)} {...props} />
);

export const Stack = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div className={cn("grid min-w-0 gap-5", className)} {...props} />
);
