"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { createContext, use, useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { GET } from "@/app/api/notifications/summary/route";
import { isOnline } from "@/hooks/use-online";
import { api, isSessionExpired } from "@/lib/api";

const POLL_MS = 120_000;
const UnreadContext = createContext<{ unread: number; setUnread: (count: number) => void }>({
  unread: 0,
  setUnread: () => undefined,
});

/**
 * Питає сервер про нові сповіщення, лише коли застосунок на екрані. Цей самий запит подовжує сеанс,
 * тому користувача не викидає посеред робочого дня.
 */
export function UnreadProvider({ initial, children }: { initial: number; children: React.ReactNode }) {
  const [unread, setUnread] = useState(initial);
  const check = useCallback(async () => {
    if (document.visibilityState !== "visible" || !isOnline()) return;
    try {
      setUnread((await api<typeof GET>("GET", "/api/notifications/summary")).unread);
    } catch (error) {
      if (isSessionExpired(error))
        window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => void check(), POLL_MS);
    const onVisible = (): void => void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [check]);

  const value = useMemo(() => ({ unread, setUnread }), [unread]);
  return <UnreadContext value={value}>{children}</UnreadContext>;
}

export const useUnread = () => use(UnreadContext);

export function NotificationsBell({ className }: { className?: string }) {
  const { unread } = useUnread();
  return (
    <Button asChild variant="ghost" size="icon" className={className}>
      <Link href="/notifications" aria-label={unread ? `Сповіщення, непрочитаних: ${unread}` : "Сповіщення"}>
        <Bell className="size-[1.375rem]" />
        {unread > 0 && (
          <span
            aria-hidden
            className="absolute top-1 right-1 grid h-[1.125rem] min-w-[1.125rem] place-items-center rounded-full bg-destructive px-1 text-2xs font-semibold text-destructive-foreground tabular-nums"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Link>
    </Button>
  );
}
