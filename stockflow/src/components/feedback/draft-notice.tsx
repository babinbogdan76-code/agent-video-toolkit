"use client";

import { Notice } from "@/components/feedback/notice";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import type { Draft } from "@/hooks/use-draft";
import { formatDateTime } from "@/lib/format";

/** Пояснює, звідки у щойно відкритій формі дані, і дає почати з порожньої. */
export function DraftNotice({
  draft,
  children,
}: {
  draft: Pick<Draft<never>, "restoredAt" | "startOver">;
  children?: React.ReactNode;
}) {
  const { timezone } = useSession();
  if (!draft.restoredAt) return null;
  return (
    <Notice
      title="Відновлено незавершену форму"
      actions={
        <Button size="sm" variant="secondary" onClick={draft.startOver}>
          Почати спочатку
        </Button>
      }
    >
      Ви заповнювали її {formatDateTime(draft.restoredAt, timezone)}. {children}
    </Notice>
  );
}
