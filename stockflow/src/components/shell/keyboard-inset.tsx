"use client";

import { useEffect } from "react";

/** Якщо видима частина вікна менша хоча б на стільки, це клавіатура, а не панель браузера. */
export const KEYBOARD_MIN = 120;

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
 *
 * Safari показує поле над клавіатурою, але не знає про панель, яка туди щойно піднялася. Тому поле, яке опинилося під
 * нею або за краєм нижчого вікна, прокручується назад у видиму частину: її межі задає scroll-padding у стилях.
 */
export function KeyboardInset() {
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const touch = window.matchMedia("(pointer: coarse)");
    let frame = 0;
    let pressed = false;
    let revealed: Element | null = null;
    let height = 0;
    const reveal = (field: Element | null): void => {
      // Лише коли змінилася клавіатура або поле: сторінку, яку людина прокрутила сама, рухати не можна.
      const same = field === revealed && viewport?.height === height;
      revealed = field;
      height = viewport?.height ?? 0;
      if (same || !field || height > window.innerHeight - KEYBOARD_MIN) return;
      // Пошук товару стає під шапку сам (ProductPicker).
      if (field.getAttribute("role") !== "combobox") field.scrollIntoView({ block: "nearest" });
    };
    // Поле, яке зникло разом зі своїм вікном, у Safari не повідомляє про втрату фокуса. Екранна клавіатура, закрившись,
    // сама змінить висоту вікна, а зі сканером чи зовнішньою клавіатурою жодної події не було б.
    const removal = new MutationObserver(() => {
      if (!opensKeyboard(document.activeElement)) update();
    });
    const update = (): void => {
      cancelAnimationFrame(frame);
      if (pressed) return;
      frame = requestAnimationFrame(() => {
        const open = touch.matches && opensKeyboard(document.activeElement);
        const inset =
          open && viewport ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)) : 0;
        if (open) {
          root.dataset.keyboard = "open";
          removal.observe(document.body, { childList: true, subtree: true });
        } else {
          delete root.dataset.keyboard;
          removal.disconnect();
        }
        root.style.setProperty("--keyboard", `${inset}px`);
        if (open && viewport) root.style.setProperty("--visible", `${Math.round(viewport.height)}px`);
        else root.style.removeProperty("--visible");
        reveal(open ? document.activeElement : null);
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
      removal.disconnect();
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
