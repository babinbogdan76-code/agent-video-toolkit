import type * as React from "react";
import Link from "next/link";
import { Delta } from "@/components/delta";
import { Split } from "@/components/layout/split";
import { LinkPressed } from "@/components/list/link-pressed";
import { dec } from "@/lib/decimal";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

interface StatementPart {
  id: string;
  label: string;
  value: string;
  href?: string;
}

export interface StatementLine {
  label: React.ReactNode;
  value: string;
  sign?: "+" | "−" | "=";
  hint?: React.ReactNode;
  previous?: string;
  good?: "up" | "down";
  /** Проміжний підсумок і головний результат. */
  level?: "total" | "result";
  /** З чого складається рядок. Частина з адресою веде до своїх записів. */
  parts?: StatementPart[];
}

/** Обчислення у стовпчик: знак, назва з поясненням, сума. Так само, як його писали б на папері. */
export function Statement({ lines, className }: { lines: StatementLine[]; className?: string }) {
  return (
    <dl className={cn("grid", className)}>
      {lines.map((line, index) => (
        <div
          key={index}
          className={cn(
            "flex flex-wrap items-start gap-x-2 py-2.5 first:pt-0 last:pb-0",
            line.level && "border-t border-foreground/25",
            !line.level && index > 0 && !lines[index - 1]?.level && "border-t",
          )}
        >
          <dt className={cn("flex flex-word gap-2", line.level && "font-semibold")}>
            <span aria-hidden className="w-3.5 shrink-0 text-center font-normal text-muted-foreground">
              {line.sign}
            </span>
            <span className="min-w-0">
              {line.label}
              {line.hint && (
                <span className="mt-0.5 block text-xs font-normal text-pretty text-muted-foreground">{line.hint}</span>
              )}
            </span>
          </dt>
          <dd className="ml-auto text-right">
            <span
              className={cn(
                "block whitespace-nowrap tabular-nums",
                line.level === "result" ? "text-xl font-display" : line.level ? "font-semibold" : undefined,
                line.level && dec(line.value).isNegative() && "text-destructive",
              )}
            >
              {formatMoney(line.value)}
            </span>
            {line.previous !== undefined && <Delta current={line.value} previous={line.previous} good={line.good} />}
          </dd>
          {line.parts && line.parts.length > 0 && (
            <dd className="mt-1.5 w-full pl-5.5">
              <ul className="grid grid-cols-1 gap-1 text-xs text-muted-foreground">
                {line.parts.map((part) => (
                  <li key={part.id}>
                    <Part {...part} />
                  </li>
                ))}
              </ul>
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

function Part({ label, value, href }: StatementPart) {
  const row = (
    <Split as="span" end={<span className="whitespace-nowrap tabular-nums">{formatMoney(value)}</span>}>
      <span className={cn("break-words", href && "underline decoration-border underline-offset-4")}>{label}</span>
    </Split>
  );
  if (!href) return row;
  return (
    // Натискати можна весь рядок, а не лише слово: пальцем у дрібний підпис не влучити.
    <Link
      href={href}
      prefetch={false}
      className="relative -mx-2 flex min-h-10 items-center overflow-hidden rounded-lg px-2 transition-colors hover:bg-accent/60 active:bg-accent lg:min-h-8"
    >
      {row}
      <LinkPressed />
    </Link>
  );
}

/** Співвідношення поруч: по два або всі в рядок. Завелике число забирає рядок собі, а не вилазить за картку. */
export const Ratios = ({ children }: { children: React.ReactNode }) => (
  <div className="@container">
    <dl className="flex flex-wrap gap-x-5 gap-y-4">{children}</dl>
  </div>
);

/** Співвідношення: значення, назва і те, як його рахують. */
export function Ratio({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="min-w-max flex-[1_1_40%] @min-[34rem]:flex-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>
        <span className="text-xl font-display whitespace-nowrap tabular-nums">{value}</span>
        <span className="mt-0.5 block text-xs text-pretty text-muted-foreground contain-inline-size">{hint}</span>
      </dd>
    </div>
  );
}
