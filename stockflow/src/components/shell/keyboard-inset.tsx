"use client";

import { useEffect } from "react";

const TEXT_INPUTS = new Set(["text", "search", "email", "password", "tel", "url", "number", ""]);
const opensKeyboard = (element: Element | null): boolean =>
  element instanceof HTMLTextAreaElement ||
  (element instanceof HTMLInputElement && !element.readOnly && TEXT_INPUTS.has(element.type));

/**
 * Safari на iPhone не зменшує сторінку, коли відкриває клавіатуру, тому панель дій опинилася б під нею.
 * Тут вимірюється висота клавіатури, а стилі піднімають панель і ховають нижнє меню. Окремо записано висоту видимої
 * частини: Safari вміє зсувати її всередині сторінки, і тоді до низу екрана вже не стільки, скільки займає клавіатура.
 *
 * Натискання на кнопку забирає фокус із поля, і панель опускається. Доки палець на екрані, вона мусить стояти на місці:
 * інакше кнопка втекла б з-під нього, а натискання зникло б.
 */
export function KeyboardInset() {
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const touch = window.matchMedia("(pointer: coarse)");
    let frame = 0;
    let pressed = false;
    const update = (): void => {
      cancelAnimationFrame(frame);
      if (pressed) return;
      frame = requestAnimationFrame(() => {
        const open = touch.matches && opensKeyboard(document.activeElement);
        const inset =
          open && viewport ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)) : 0;
        if (open) root.dataset.keyboard = "open";
        else delete root.dataset.keyboard;
        root.style.setProperty("--keyboard", `${inset}px`);
        if (open && viewport) root.style.setProperty("--visible", `${Math.round(viewport.height)}px`);
        else root.style.removeProperty("--visible");
      });
    };
    const press = (): void => {
      pressed = true;
    };
    // Наступний кадр настає вже після події click.
    const release = (): void => {
      pressed = false;
      update();
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("pointercancel", release, true);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
    };
  }, []);
  return null;
}
