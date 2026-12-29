"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { checkConnection } from "@/hooks/use-online";

const MINUTE = 60_000;
/** Дані, прочитані менше хвилини тому, після повернення в застосунок не перечитуються. */
const RETURN_MS = MINUTE;
/** Так часто оновлюється сторінка, яка просто відкрита на екрані. */
const IDLE_MS = 5 * MINUTE;

/**
 * Телефон тримає згорнутий застосунок у пам'яті годинами, а на комп'ютері сторінка буває відкрита цілий день. Без
 * оновлення на екрані стояли б учорашні числа з підписом «Сьогодні». Введене у форми оновлення не чіпає, але поки людина
 * працює зі сторінкою, рядки під її пальцем самі не змінюються. Так само застосунок отримує нову версію StockFlow.
 */
export function FreshData() {
  const router = useRouter();
  useEffect(() => {
    let refreshedAt = Date.now();
    let touchedAt = refreshedAt;
    const refresh = async (): Promise<void> => {
      if (document.visibilityState !== "visible") return;
      refreshedAt = Date.now();
      if (await checkConnection()) router.refresh();
    };
    const onReturn = (): void => {
      if (Date.now() - refreshedAt >= RETURN_MS) void refresh();
    };
    const onTouch = (): void => {
      touchedAt = Date.now();
    };
    const timer = setInterval(() => {
      if (Date.now() - Math.max(refreshedAt, touchedAt) >= IDLE_MS) void refresh();
    }, MINUTE);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("pointerdown", onTouch, true);
    window.addEventListener("keydown", onTouch, true);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pointerdown", onTouch, true);
      window.removeEventListener("keydown", onTouch, true);
    };
  }, [router]);
  return null;
}
