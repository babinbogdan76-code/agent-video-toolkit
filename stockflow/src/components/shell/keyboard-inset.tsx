"use client";

import { useEffect } from "react";

const TEXT_INPUTS = new Set(["text", "search", "email", "password", "tel", "url", "number", ""]);
const opensKeyboard = (element: Element | null): boolean =>
  element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && !element.readOnly && TEXT_INPUTS.has(element.type));

/**
 * Safari на iPhone не зменшує сторінку, коли відкриває клавіатуру, тому панель дій опинилася б під нею.
 * Тут вимірюється висота клавіатури, а стилі піднімають панель і ховають нижнє меню.
 */
export function KeyboardInset() {
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const touch = window.matchMedia("(pointer: coarse)");
    let frame = 0;
    const update = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const open = touch.matches && opensKeyboard(document.activeElement);
        const inset = open && viewport ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)) : 0;
        if (open) root.dataset.keyboard = "open";
        else delete root.dataset.keyboard;
        root.style.setProperty("--keyboard", `${inset}px`);
      });
    };
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
    };
  }, []);
  return null;
}
