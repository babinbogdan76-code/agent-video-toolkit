"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { POST } from "@/app/api/inventory/[id]/apply/route";
import { Unconfirmed } from "@/components/feedback/unconfirmed";
import { SubmitBar } from "@/components/form/submit-bar";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { DEVICE_PREFIX } from "@/lib/device";

export function ApplyInventory({ countId, canApply, empty }: { countId: string; canApply: boolean; empty: boolean }) {
  const router = useRouter();
  const action = useAction<typeof POST>("POST", `/api/inventory/${countId}/apply`, {
    idempotent: true,
    persist: `${DEVICE_PREFIX}inventory:${countId}`,
    refresh: false,
    timeoutMs: 120_000,
    success: ({ different }) =>
      different > 0 ? "Інвентаризацію завершено, залишки оновлено" : "Інвентаризацію завершено, розбіжностей немає",
    onSuccess: () => {
      router.replace(`/inventory/${countId}`);
      router.refresh();
    },
  });
  return (
    <>
      <Unconfirmed action={action} what="завершення інвентаризації" className="mt-5" />
      <SubmitBar>
        <Button asChild variant="outline">
          <Link href={`/inventory/${countId}`}>До підрахунку</Link>
        </Button>
        {canApply && (
          <Button pending={action.pending} disabled={empty || action.unconfirmed} onClick={() => void action.run()}>
            Застосувати
          </Button>
        )}
      </SubmitBar>
    </>
  );
}
