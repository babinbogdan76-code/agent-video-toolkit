"use client";

import { useLayoutEffect } from "react";
import { applyTheme } from "@/hooks/use-theme";

/**
 * Зазвичай тему вмикає вбудований скрипт ще до малювання. Але сторінку «не знайдено» або «немає доступу»
 * React малює у браузері цілком і такі скрипти не виконує, тому тут тема застосовується ще раз.
 */
export function ThemeSync() {
  useLayoutEffect(applyTheme, []);
  return null;
}
