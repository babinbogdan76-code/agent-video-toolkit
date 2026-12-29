import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { Split } from "@/components/layout/split";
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
    <header className="group/header sticky top-0 z-30 -mx-4 mb-4 bg-background px-4 pt-[env(safe-area-inset-top)] pb-1 sm:-mx-6 sm:px-6 lg:static lg:mx-0 lg:mb-5 lg:bg-transparent lg:px-0 lg:pb-0 cramped:not-focus-within:static">
      {/* На вузькому екрані кнопки переходять під заголовок, а не стискають його до розірваних слів. */}
      <div className="flex min-h-14 flex-wrap items-center gap-2 py-1 lg:min-h-11 lg:gap-3 lg:py-0 cramped:group-focus-within/header:hidden">
        {back && (
          <Button asChild variant="ghost" size="icon" className="-ml-3 lg:-ml-2">
            <Link href={back.href} aria-label={`Назад: ${back.label}`}>
              <ChevronLeft className="size-6" />
            </Link>
          </Button>
        )}
        <h1 className="line-clamp-2 flex-word text-xl leading-[1.15] font-display break-words lg:text-2xl">{title}</h1>
        {actions && <div className="ml-auto flex shrink-0 items-center gap-1.5 lg:gap-2">{actions}</div>}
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
        <div className="mb-2 flex min-h-9 flex-wrap items-center gap-x-3 px-1">
          <div className="flex-word">
            {title && <h2 className="text-base font-semibold">{title}</h2>}
            {description && <p className="text-xs text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="ml-auto flex items-center gap-3">{actions}</div>}
        </div>
      )}
      <div className={cn("rounded-2xl border bg-card", flush ? "overflow-hidden" : "p-4")}>{children}</div>
    </section>
  );
}

/** Пари «назва і значення»: реквізити документа, склад суми. */
// grid-cols-1: стовпець не ширший за картку, навіть коли значення (артикул, адреса пошти) не має пробілів.
export const Facts = ({ className, ...props }: React.ComponentProps<"dl">) => (
  <dl className={cn("grid grid-cols-1 gap-2.5", className)} {...props} />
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
    <div className={cn("flex flex-wrap items-baseline gap-x-4", strong && "font-semibold", className)}>
      <dt className={cn("flex-word", !strong && "text-muted-foreground")}>
        {label}
        {hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}
      </dt>
      <dd className="ml-auto max-w-[65%] text-right break-words tabular-nums">{children}</dd>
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
      <Split
        as="span"
        className="items-center"
        end={
          (value !== undefined || detail) && (
            <>
              {value !== undefined && (
                <span className="block font-semibold whitespace-nowrap tabular-nums">{value}</span>
              )}
              {detail && <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>}
            </>
          )
        }
      >
        <span className="line-clamp-2 font-medium break-words">{title}</span>
        {subtitle && <span className="mt-0.5 block text-xs text-muted-foreground">{subtitle}</span>}
      </Split>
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
