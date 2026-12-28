"use client";

import { useLinkStatus } from "next/link";

/** Натиснутий рядок лишається виділеним, поки відкривається наступна сторінка: видно, що дотик спрацював. */
export function LinkPressed() {
  const { pending } = useLinkStatus();
  return pending ? <span aria-hidden className="pointer-events-none absolute inset-0 bg-foreground/6" /> : null;
}
