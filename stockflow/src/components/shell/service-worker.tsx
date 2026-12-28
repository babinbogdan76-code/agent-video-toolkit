"use client";

import { useEffect } from "react";

/** Вмикає роботу як застосунку: кеш статичних файлів і сторінку «Немає інтернету». Дані не кешуються. */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch((error: unknown) => console.warn("Service Worker не зареєстровано", error));
  }, []);
  return null;
}
