"use client";

import { WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useOnline } from "@/hooks/use-online";

/** Поки немає зв'язку, застосунок про це каже. Коли він повертається, оновлює дані сторінки. */
export function NetworkStatus() {
  const online = useOnline();
  const router = useRouter();
  const wasOffline = useRef(false);

  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
    } else if (wasOffline.current) {
      wasOffline.current = false;
      toast.success("З'єднання відновлено");
      router.refresh();
    }
  }, [online, router]);

  if (online) return null;
  return (
    <div role="status" className="sticky top-0 z-40 flex items-center justify-center gap-2 bg-warning-soft px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 text-center text-xs font-medium text-warning">
      <WifiOff aria-hidden className="size-4 shrink-0" />
      Немає інтернету. Дані на екрані можуть бути застарілими, зберегти зміни зараз не вийде.
    </div>
  );
}
