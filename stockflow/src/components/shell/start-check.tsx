"use client";

import { useEffect } from "react";
import { Notice } from "@/components/feedback/notice";
import { Button } from "@/components/ui/button";
import { NOT_STARTED_ID } from "@/lib/start-script";

/** Посилання, а не кнопка: воно працює і тоді, коли скрипти не завантажилися. */
const RELOAD = (
  <Button asChild size="sm" variant="outline">
    <a href="">Оновити сторінку</a>
  </Button>
);

/** Позначає, що застосунок запустився. Якщо позначки немає, startScript показує це повідомлення сам. */
export function StartCheck() {
  useEffect(() => {
    document.documentElement.dataset.started = "";
    document.getElementById(NOT_STARTED_ID)!.hidden = true;
  }, []);
  return (
    <div
      id={NOT_STARTED_ID}
      hidden
      suppressHydrationWarning
      className="fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 mx-auto max-w-md rounded-2xl bg-background"
    >
      <Notice kind="danger" title="StockFlow не запустився" actions={RELOAD}>
        Сторінка завантажилася не повністю, тому кнопки не відповідають. Якщо оновлення не допоможе, перевірте версію
        системи: на iPhone потрібна iOS 16.4 або новіша.
      </Notice>
    </div>
  );
}
