"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { POST } from "@/app/api/inventory/[id]/apply/route";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { SubmitBar } from "@/components/form/submit-bar";
import { Button } from "@/components/ui/button";
import { useCounting } from "@/features/inventory/counting";
import { UnsavedCounts } from "@/features/inventory/unsaved-counts";
import { useAction } from "@/hooks/use-action";
import { DEVICE_PREFIX } from "@/lib/device";

export function ApplyInventory({ countId, canApply, empty }: { countId: string; canApply: boolean; empty: boolean }) {
  const router = useRouter();
  const { pending, writing, unsettled } = useCounting();
  const unsaved = pending.some(({ item }) => !writing.includes(item.id));
  const action = useAction<typeof POST>("POST", `/api/inventory/${countId}/apply`, {
    idempotent: true,
    persist: `${DEVICE_PREFIX}inventory:${countId}`,
    timeoutMs: 120_000,
    success: ({ different }) =>
      different > 0 ? "Інвентаризацію завершено, залишки оновлено" : "Інвентаризацію завершено, розбіжностей немає",
    leave: () => router.replace(`/inventory/${countId}`),
  });
  return (
    <>
      <Unconfirmed action={action} what="завершення інвентаризації" className="mt-5" />
      <SubmitBar>
        <Button asChild variant="outline">
          <Link href={`/inventory/${countId}`}>До підрахунку</Link>
        </Button>
        {canApply && (
          // Поки останні числа записуються або не записані, підсумок на екрані ще не той, який буде застосовано.
          <Button
            pending={action.pending || (unsettled && !unsaved)}
            disabled={empty || unsaved || action.unconfirmed}
            onClick={() => void action.run()}
          >
            Застосувати
          </Button>
        )}
        <UnsavedCounts hint="Без них підсумок неповний" />
      </SubmitBar>
    </>
  );
}
