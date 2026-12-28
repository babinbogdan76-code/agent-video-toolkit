"use client";

import { useEffect } from "react";
import { Notice } from "@/components/feedback/notice";
import { Button } from "@/components/ui/button";
import type { Action } from "@/hooks/use-action";
import { useOnline } from "@/hooks/use-online";

interface UnconfirmedProps {
  action: Pick<Action<unknown>, "unconfirmed" | "checking"> &
    Record<"confirm" | "verify" | "abandon", () => Promise<unknown>>;
  /** Що саме не підтверджено, наприклад «продаж». */
  what: string;
  className?: string;
}

/**
 * З'єднання обірвалося посеред операції. Застосунок не вважає її виконаною і не повторює наосліп:
 * щойно мережа повернулася, питає сервер за ключем операції, а повторює лише за згодою людини.
 */
export function Unconfirmed({ action, what, className }: UnconfirmedProps) {
  const online = useOnline();
  const { unconfirmed, verify } = action;
  useEffect(() => {
    if (online && unconfirmed) void verify();
  }, [online, unconfirmed, verify]);

  if (!unconfirmed) return null;
  return (
    <Notice
      kind="warning"
      className={className}
      title={`Невідомо, чи збережено ${what}`}
      actions={
        <>
          <Button size="sm" pending={action.checking} disabled={!online} onClick={() => void action.confirm()}>
            Перевірити й повторити
          </Button>
          <Button size="sm" variant="ghost" disabled={!online || action.checking} onClick={() => void action.abandon()}>
            Не повторювати
          </Button>
        </>
      }
    >
      {online
        ? "Сервер не відповів. Якщо він уже все зберіг, вдруге операція не виконається."
        : "Зник інтернет. Щойно він з'явиться, перевіримо стан операції на сервері."}
    </Notice>
  );
}
