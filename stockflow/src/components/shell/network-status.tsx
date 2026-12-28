"use client";

import { WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useOnline } from "@/hooks/use-online";

const RETRY_MS = 1_500;

const serverAnswers = (signal: AbortSignal): Promise<boolean> =>
  fetch("/api/health", { cache: "no-store", signal }).then(
    (response) => response.ok,
    () => false,
  );

/**
 * Поки немає зв'язку, застосунок про це каже. Коли він повертається, оновлює дані сторінки.
 * Телефон повідомляє про мережу трохи раніше, ніж вона починає працювати, тому спершу чекаємо на відповідь сервера.
 */
export function NetworkStatus() {
  const online = useOnline();
  const router = useRouter();
  const wasOffline = useRef(false);

  useEffect(() => {
    if (!online) wasOffline.current = true;
    if (!online || !wasOffline.current) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const check = async (): Promise<void> => {
      const answered = await serverAnswers(controller.signal);
      if (controller.signal.aborted) return;
      if (!answered) {
        timer = setTimeout(() => void check(), RETRY_MS);
        return;
      }
      wasOffline.current = false;
      toast.success("З'єднання відновлено");
      router.refresh();
    };
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [online, router]);

  if (online) return null;
  return (
    <div
      role="status"
      className="sticky top-0 z-40 flex items-center justify-center gap-2 bg-warning-soft px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 text-center text-xs font-medium text-warning"
    >
      <WifiOff aria-hidden className="size-4 shrink-0" />
      Немає інтернету. Дані на екрані можуть бути застарілими, зберегти зміни зараз не вийде.
    </div>
  );
}
