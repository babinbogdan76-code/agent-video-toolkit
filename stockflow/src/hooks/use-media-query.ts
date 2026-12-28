"use client";

import { useSyncExternalStore } from "react";

/** Під час рендеру на сервері розмір екрана невідомий, тому спершу повертається мобільний варіант. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const useIsDesktop = (): boolean => useMediaQuery("(min-width: 1024px)");
