"use client";

import { WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { showConnected, showNoConnection } from "@/hooks/use-action";
import { useOnline } from "@/hooks/use-online";

/** Посилання без зв'язку відкрило б «Немає інтернету» замість сторінки, з якою людина саме працює. */
function stay(event: MouseEvent): void {
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  const leaves = link?.href.startsWith(`${window.location.origin}/`) && !link.getAttribute("href")!.startsWith("#");
  if (!leaves) return;
  event.preventDefault();
  showNoConnection();
}

/** Поки немає зв'язку, застосунок про це каже і лишає людину на її сторінці. Коли він повертається, оновлює дані. */
export function NetworkStatus() {
  const online = useOnline();
  const router = useRouter();
  const wasOffline = useRef(false);

  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      document.addEventListener("click", stay, true);
      return () => document.removeEventListener("click", stay, true);
    }
    if (!wasOffline.current) return;
    wasOffline.current = false;
    showConnected();
    router.refresh();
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
