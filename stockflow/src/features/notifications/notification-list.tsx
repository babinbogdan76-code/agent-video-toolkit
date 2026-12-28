"use client";

import { CheckCheck, CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { POST } from "@/app/api/notifications/read/route";
import { LinkPressed } from "@/components/list/link-pressed";
import { useUnread } from "@/components/shell/unread";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import type { NotificationItem } from "@/server/services/notifications";
import { cn } from "@/lib/utils";

const SEVERITY = {
  CRITICAL: { icon: CircleAlert, className: "text-destructive", label: "Важливо" },
  WARNING: { icon: TriangleAlert, className: "text-warning", label: "Увага" },
  INFO: { icon: Info, className: "text-info", label: "До відома" },
} as const;

export function MarkAllReadButton() {
  const { setUnread } = useUnread();
  const read = useAction<typeof POST>("POST", "/api/notifications/read", {
    success: "Усі сповіщення прочитано",
    onSuccess: ({ unread }) => setUnread(unread),
  });
  return (
    <Button
      variant="outline"
      pending={read.pending}
      onClick={() => void read.run({ ids: "all" })}
      className="max-lg:size-11 max-lg:px-0"
      aria-label="Прочитати всі"
    >
      <CheckCheck /> <span className="max-lg:hidden">Прочитати всі</span>
    </Button>
  );
}

export function NotificationList({ items, timezone }: { items: NotificationItem[]; timezone: string }) {
  const { setUnread } = useUnread();
  const read = useAction<typeof POST>("POST", "/api/notifications/read", {
    onSuccess: ({ unread }) => setUnread(unread),
  });
  // Перехід за посиланням не чекає відповіді: якщо запит не дійде, сповіщення просто лишиться непрочитаним.
  const seen = (item: NotificationItem): void => {
    if (item.is_read) return;
    void api<typeof POST>("POST", "/api/notifications/read", { body: { ids: [item.id] } })
      .then(({ unread }) => setUnread(unread))
      .catch(() => undefined);
  };

  return (
    <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
      {items.map((item) => {
        const { icon: Icon, className, label } = SEVERITY[item.severity];
        const content = (
          <>
            <Icon
              role="img"
              aria-label={label}
              className={cn("mt-px size-5 shrink-0", item.resolved_at ? "text-muted-foreground" : className)}
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-start justify-between gap-3">
                <span className={cn("min-w-0 break-words", item.is_read ? "font-medium" : "font-semibold")}>
                  {item.title}
                </span>
                {!item.is_read && (
                  <span role="img" aria-label="Непрочитане" className="mt-1.5 size-2.5 shrink-0 rounded-full bg-info" />
                )}
              </span>
              <span className="mt-0.5 block text-sm text-pretty break-words text-muted-foreground">{item.body}</span>
              <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                {formatRelative(item.reminded_at, timezone)}
                {item.resolved_at && (
                  <span className="inline-flex items-center gap-1 font-medium text-success">
                    <CircleCheck aria-hidden className="size-3.5" /> Вирішено
                  </span>
                )}
              </span>
            </span>
          </>
        );
        const layout = "flex w-full gap-3 px-4 py-3.5 text-left";
        const interactive = cn(
          layout,
          "transition-colors hover:bg-accent/60 focus-visible:-outline-offset-2 active:bg-accent",
        );
        return (
          <li key={item.id} className="relative">
            {item.link ? (
              <Link href={item.link} prefetch={false} onClick={() => seen(item)} className={interactive}>
                {content}
                <LinkPressed />
              </Link>
            ) : item.is_read ? (
              <div className={layout}>{content}</div>
            ) : (
              <button
                type="button"
                disabled={read.pending}
                onClick={() => void read.run({ ids: [item.id] })}
                className={interactive}
              >
                {content}
                <span className="sr-only">Позначити прочитаним</span>
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
