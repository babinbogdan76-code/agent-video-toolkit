import type { FocusEvent } from "react";

/**
 * Виділяє вміст поля, щоб набране замінило старе число, а не дописалося до нього.
 * Браузер ставить курсор уже після події focus, тому виділяти треба в наступному кадрі: раннє виділення він зняв би.
 * І лише якщо людина ще в цьому полі: `select()` забирає фокус собі, і набраний далі текст потрапив би не туди.
 */
export function selectOnFocus(event: FocusEvent<HTMLInputElement>): void {
  const input = event.currentTarget;
  requestAnimationFrame(() => {
    if (document.activeElement === input) input.select();
  });
}
