"use client";

import type { POST } from "@/app/api/inventory/[id]/cancel/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { Button } from "@/components/ui/button";

export function CancelInventory({ countId }: { countId: string }) {
  return (
    <ConfirmAction<typeof POST>
      method="POST"
      url={`/api/inventory/${countId}/cancel`}
      title="Скасувати інвентаризацію?"
      description="Залишки не зміняться. Пораховане лишиться в історії, але продовжити підрахунок уже не вийде."
      confirmLabel="Скасувати інвентаризацію"
      cancelLabel="Продовжити підрахунок"
      destructive
      success="Інвентаризацію скасовано"
      trigger={<Button variant="ghost">Скасувати</Button>}
    />
  );
}
