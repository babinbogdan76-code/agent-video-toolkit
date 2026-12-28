"use client";

import { useCallback, useSyncExternalStore } from "react";
import { THEMES, THEME_COLOR, THEME_KEY, type Theme } from "@/lib/theme";

const CHANGED = "stockflow:theme";
const systemDark = (): MediaQueryList => window.matchMedia("(prefers-color-scheme: dark)");

function read(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY) as Theme | null;
    return saved && THEMES.includes(saved) ? saved : "system";
  } catch {
    return "system";
  }
}

const isDark = (theme: Theme): boolean => theme === "dark" || (theme === "system" && systemDark().matches);

export function applyTheme(): void {
  const dark = isDark(read());
  document.documentElement.classList.toggle("dark", dark);
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.append(meta);
  }
  meta.content = dark ? THEME_COLOR.dark : THEME_COLOR.light;
}

export function subscribeTheme(onChange: () => void): () => void {
  const system = systemDark();
  const update = (): void => {
    applyTheme();
    onChange();
  };
  system.addEventListener("change", update);
  window.addEventListener("storage", update);
  window.addEventListener(CHANGED, update);
  return () => {
    system.removeEventListener("change", update);
    window.removeEventListener("storage", update);
    window.removeEventListener(CHANGED, update);
  };
}

export function useTheme(): { theme: Theme; dark: boolean; setTheme: (theme: Theme) => void } {
  const theme = useSyncExternalStore(subscribeTheme, read, () => "system" as const);
  const dark = useSyncExternalStore(
    subscribeTheme,
    () => isDark(read()),
    () => false,
  );
  const setTheme = useCallback((next: Theme) => {
    try {
      if (next === "system") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, next);
    } catch {
      // приватний режим без сховища: тема діятиме до закриття сторінки
    }
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  return { theme, dark, setTheme };
}
