"use client";

import { RefreshCw } from "lucide-react";
import { Notice } from "@/components/feedback/notice";
import { Button } from "@/components/ui/button";

interface UnconfirmedProps {
  action: { unconfirmed: boolean; pending: boolean; confirm: () => Promise<unknown> };
  /** Що саме не підтверджено, наприклад «продаж». */
  what: string;
}

/**
 * З'єднання обірвалося посеред операції. Застосунок не вважає її виконаною і не повторює наосліп:
 * спершу питає сервер за ключем операції.
 */
export function Unconfirmed({ action, what }: UnconfirmedProps) {
  if (!action.unconfirmed) return null;
  return (
    <Notice
      kind="warning"
      title="Сервер не відповів"
      actions={
        <Button size="sm" pending={action.pending} onClick={() => void action.confirm()}>
          <RefreshCw /> Перевірити стан
        </Button>
      }
    >
      Невідомо, чи збережено {what}. Перевірте стан, коли з&apos;явиться інтернет: якщо сервер уже все зберіг, вдруге це не виконається.
    </Notice>
  );
}
