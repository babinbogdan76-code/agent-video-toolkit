"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef } from "react";
import { checkConnection, isOutdated, useOnline } from "@/hooks/use-online";
import { hasUnsaved, noteTyped } from "@/lib/unsaved";

const MINUTE = 60_000;
/** Дані, прочитані менше хвилини тому, після повернення в застосунок не перечитуються. */
const RETURN_MS = MINUTE;
/** Так часто оновлюється сторінка, яка просто відкрита на екрані. */
const IDLE_MS = 5 * MINUTE;

/**
 * Телефон тримає згорнутий застосунок у пам'яті годинами, а на комп'ютері сторінка буває відкрита цілий день. Без
 * оновлення на екрані стояли б учорашні числа з підписом «Сьогодні». Тому сторінка оновлюється, коли повернулася людина,
 * повернувся зв'язок або її давно не торкалися. Поки людина працює, рядки під її пальцем самі не змінюються.
 *
 * Введене таке оновлення не чіпає. Виняток: якщо на сервері вже нова версія StockFlow, воно перезавантажує сторінку. Тоді
 * воно чекає, доки людина закінчить: наступний перехід між сторінками однаково відкриє нову версію.
 */
export function FreshData() {
  const router = useRouter();
  const online = useOnline();
  const wasOnline = useRef(true);

  const refresh = useEffectEvent(() => {
    const unfinished = hasUnsaved() || document.querySelector("[role=dialog], [role=alertdialog]") !== null;
    if (!isOutdated() || !unfinished) router.refresh();
  });

  useEffect(() => {
    if (online && !wasOnline.current) refresh();
    wasOnline.current = online;
  }, [online]);

  useEffect(() => {
    let refreshedAt = Date.now();
    let touchedAt = refreshedAt;
    const update = async (): Promise<void> => {
      if (document.visibilityState !== "visible") return;
      refreshedAt = Date.now();
      if (await checkConnection()) refresh();
    };
    const onReturn = (): void => {
      if (Date.now() - refreshedAt >= RETURN_MS) void update();
    };
    const onTouch = (): void => {
      touchedAt = Date.now();
    };
    const timer = setInterval(() => {
      if (Date.now() - Math.max(refreshedAt, touchedAt) >= IDLE_MS) void update();
    }, MINUTE);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("pointerdown", onTouch, true);
    window.addEventListener("keydown", onTouch, true);
    window.addEventListener("input", noteTyped, true);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pointerdown", onTouch, true);
      window.removeEventListener("keydown", onTouch, true);
      window.removeEventListener("input", noteTyped, true);
    };
  }, []);
  return null;
}
