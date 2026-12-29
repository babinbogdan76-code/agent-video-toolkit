"use client";

import { type Ref, type RefObject, useEffect, useImperativeHandle, useRef } from "react";

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** На екрані вже не те, що намалював сервер. */
const isChanged = (control: Control): boolean =>
  control instanceof HTMLSelectElement
    ? [...control.options].some((option) => option.defaultSelected && !option.selected)
    : control.value !== control.defaultValue;

/** Повторює для React введене раніше, ніби людина зробила це щойно. */
function replay(control: Control, value: string): void {
  const isSelect = control instanceof HTMLSelectElement;
  // React пропускає подію, якщо в полі те саме, що він бачив востаннє. Тому нове значення записуємо повз нього.
  if (!isSelect) control.value = control.defaultValue;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), "value")!.set!.call(control, value);
  control.dispatchEvent(new Event(isSelect ? "change" : "input", { bubbles: true }));
  if (document.activeElement !== control) control.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
}

/**
 * Сторінку видно і в поля вже можна писати, поки її скрипти ще в дорозі. React про таке введення не знає: на екрані
 * стояла б одна кількість, а провелася б інша. Тому поле, щойно ожило, саме повідомляє про введене. Так само й тоді,
 * коли старе значення повернув у поле браузер після оновлення сторінки.
 *
 * Потрібне лише полям, які отримують value: решту React Hook Form сам читає з екрана.
 */
export function useEarlyInput<T extends Control>(ref: Ref<T> | undefined, value: unknown): RefObject<T | null> {
  const field = useRef<T>(null);
  const controlled = value !== undefined;
  useImperativeHandle(ref, () => field.current!, []);
  useEffect(() => {
    const control = field.current;
    if (!controlled || !control || !isChanged(control)) return;
    const typed = control.value;
    // Подію просто звідси React застав би посеред власної роботи і повернув би полю старе значення.
    queueMicrotask(() => replay(control, typed));
  }, [controlled]);
  return field;
}
