import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils";

const KINDS = {
  info: { icon: Info, className: "bg-info-soft [&>svg]:text-info" },
  success: { icon: CircleCheck, className: "bg-success-soft [&>svg]:text-success" },
  warning: { icon: TriangleAlert, className: "bg-warning-soft [&>svg]:text-warning" },
  danger: { icon: CircleAlert, className: "bg-destructive-soft [&>svg]:text-destructive" },
};

interface NoticeProps extends Omit<React.ComponentProps<"div">, "title"> {
  kind?: keyof typeof KINDS;
  title?: React.ReactNode;
  actions?: React.ReactNode;
}

/** Повідомлення всередині сторінки. */
export function Notice({ kind = "info", title, actions, className, children, ...props }: NoticeProps) {
  const { icon: Icon, className: tone } = KINDS[kind];
  return (
    <div
      role={kind === "danger" ? "alert" : "status"}
      className={cn("flex gap-3 rounded-2xl px-4 py-3 text-sm", tone, className)}
      {...props}
    >
      <Icon aria-hidden className="mt-px size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn("text-pretty", title && "mt-0.5")}>{children}</div>}
        {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}
