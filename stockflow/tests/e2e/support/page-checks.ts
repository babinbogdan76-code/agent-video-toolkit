import AxeBuilder from "@axe-core/playwright";
import type { ElementHandle, Page } from "@playwright/test";

declare global {
  interface Window {
    /** Чекає два кадри: після них видно, що застосунок зробив у відповідь на подію. */
    nextFrames: () => Promise<void>;
  }
}

/** Вміст, ширший за екран: на телефоні сторінка не повинна прокручуватися вбік. Графікам дається час перемалюватися. */
export const overflow = (page: Page): Promise<string | null> =>
  page.evaluate(async () => {
    const limit = document.documentElement.clientWidth;
    for (let wait = 0; document.documentElement.scrollWidth > limit && wait < 10; wait++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    if (document.documentElement.scrollWidth <= limit) return null;
    const wide = [...document.querySelectorAll("body *")]
      .filter((element) => element.getBoundingClientRect().right > limit + 1)
      .at(-1);
    return `${document.documentElement.scrollWidth} > ${limit}: ${wide?.outerHTML.slice(0, 160) ?? ""}`;
  });

/**
 * Слова, розірвані посередині: «Прода» на одному рядку, «ж» на наступному. Не рахуються довгі слова, адреси пошти та
 * рядки, які сховало скорочення з трьома крапками.
 */
export const brokenWords = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const broken = new Set<string>();
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (texts.nextNode()) {
      const node = texts.currentNode;
      const element = node.parentElement;
      if (!element?.checkVisibility()) continue;
      const { bottom } = element.getBoundingClientRect();
      for (const { 0: token, index: start } of (node.nodeValue ?? "").matchAll(/\S+/g)) {
        if (/[@/]|\.\p{L}/u.test(token)) continue;
        for (const { 0: word, index } of token.matchAll(/(?<![\p{L}\p{N}])[\p{L}\p{N}'’]{2,20}(?![\p{L}\p{N}])/gu)) {
          range.setStart(node, start + index);
          range.setEnd(node, start + index + word.length);
          const visible = [...range.getClientRects()].filter(({ top }) => top < bottom - 1);
          const lines = new Set(visible.map(({ top }) => Math.round(top)));
          if (lines.size > 1) broken.add(`«${word}» у <${element.tagName.toLowerCase()}>`);
        }
      }
    }
    return [...broken];
  });

/** Текст, який вилазить за край кнопки чи картки або зникає за ним без трьох крапок. */
export const cutText = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const cut = new Set<string>();
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (texts.nextNode()) {
      const node = texts.currentNode;
      if (!node.nodeValue?.trim() || !node.parentElement?.checkVisibility()) continue;
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      for (let box: Element | null = node.parentElement; box; box = box.parentElement) {
        const style = getComputedStyle(box);
        const { left, right } = box.getBoundingClientRect();
        const scrolls = style.overflowX === "auto" || style.overflowX === "scroll";
        const shortened = style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none";
        // Прокручуваний рядок, скорочення з трьома крапками і текст лише для читача екрана обрізані навмисно.
        if (scrolls || shortened || style.clipPath !== "none") break;
        const framed = parseFloat(style.borderRightWidth) > 0 || !/^rgba\(.*, 0\)$/.test(style.backgroundColor);
        if (style.overflowX === "visible" && !framed && !box.matches("button, a")) continue;
        if (text.left < left - 1 || text.right > right + 1) {
          cut.add(`«${node.nodeValue.trim().slice(0, 40)}» у <${box.tagName.toLowerCase()}>`);
          break;
        }
      }
    }
    return [...cut];
  });

/** Текст поверх іншого тексту: завелика сума наїхала на назву. Панелі, закріплені над прокрученим вмістом, не рахуються. */
export const overlappingText = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    interface Line {
      node: Node;
      layer: Element | null;
      left: number;
      right: number;
      top: number;
      bottom: number;
      height: number;
    }
    const lines: Line[] = [];
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (texts.nextNode()) {
      const node = texts.currentNode;
      if (!node.nodeValue?.trim() || !node.parentElement?.checkVisibility({ opacityProperty: true })) continue;
      const clip = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };
      let layer: Element | null = null;
      let hidden = false;
      for (let box: Element | null = node.parentElement; box; box = box.parentElement) {
        const { overflowX, overflowY, position, clipPath } = getComputedStyle(box);
        hidden ||= clipPath !== "none";
        if (overflowX !== "visible" || overflowY !== "visible") {
          const edge = box.getBoundingClientRect();
          clip.left = Math.max(clip.left, edge.left);
          clip.right = Math.min(clip.right, edge.right);
          clip.top = Math.max(clip.top, edge.top);
          clip.bottom = Math.min(clip.bottom, edge.bottom);
        }
        if (position === "fixed" || position === "sticky") {
          layer = box;
          break;
        }
      }
      if (hidden) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        const line = {
          node,
          layer,
          left: Math.max(rect.left, clip.left),
          right: Math.min(rect.right, clip.right),
          top: Math.max(rect.top, clip.top),
          bottom: Math.min(rect.bottom, clip.bottom),
          height: rect.height,
        };
        if (line.right - line.left > 2 && line.bottom - line.top > 4) lines.push(line);
      }
    }
    const found = new Set<string>();
    const text = ({ node }: Line): string => `«${node.nodeValue!.trim().slice(0, 30)}»`;
    lines.sort((a, b) => a.top - b.top);
    for (const [index, a] of lines.entries())
      for (const b of lines.slice(index + 1)) {
        if (b.top >= a.bottom) break;
        // Рядок із трикрапкою має два прямокутники того самого тексту.
        if (a.node === b.node || a.layer !== b.layer) continue;
        const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const tall = Math.min(a.bottom, b.bottom) - b.top;
        // Щільні рядки одного абзацу торкаються краями: справжнє накладання ховає помітну частину літер.
        if (wide > 2 && tall > 0.4 * Math.min(a.height, b.height)) found.add(`${text(a)} і ${text(b)}`);
      }
    return [...found];
  });

/** Екранна клавіатура. Емулятор її не має, а iPhone повідомляє про неї саме так: видима частина вікна меншає. */
export const openKeyboard = (page: Page, height: number): Promise<void> =>
  page.evaluate((height) => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { configurable: true, get: () => window.innerHeight - height });
    viewport.dispatchEvent(new Event("resize"));
  }, height);

/** Поля з текстом, дрібнішим за 16 пікселів: торкнувшись такого, Safari на iPhone збільшує всю сторінку. */
export const zoomingFields = (page: Page): Promise<string[]> =>
  page
    .locator("input:not([type=checkbox], [type=radio], [type=file]), select, textarea")
    .filter({ visible: true })
    .evaluateAll((fields) =>
      fields
        .filter((field) => parseFloat(getComputedStyle(field).fontSize) < 16)
        .map((field) => `«${field.getAttribute("aria-label") ?? field.id}»: ${getComputedStyle(field).fontSize}`),
    );

/**
 * Поля, яких не видно, коли в них пишуть. Перед дотиком поле стоїть у найгіршому місці: одразу над майбутньою
 * клавіатурою, де браузер вважає його видимим, а панель дій могла б його закрити.
 */
export async function hiddenFields(page: Page, keyboard: number, within = "main"): Promise<string[]> {
  const fields = page
    .locator(within)
    .locator("input:not([type=checkbox], [type=radio], [type=file], [type=date], [readonly]), textarea")
    .filter({ visible: true });
  // Застосунок відповідає на зміну клавіатури в наступному кадрі. Лік кадрами не залежить від швидкості комп'ютера.
  await page.evaluate(() => {
    window.nextFrames = () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const hidden: string[] = [];
  for (const field of (await fields.elementHandles()) as ElementHandle<HTMLInputElement>[]) {
    await field.evaluate(async (element, keyboard) => {
      (document.activeElement as HTMLElement | null)?.blur();
      await window.nextFrames();
      if (element.closest("[role=dialog]")) element.scrollIntoView({ block: "end" });
      else window.scrollBy(0, element.getBoundingClientRect().top - (window.innerHeight - keyboard - 60));
      element.focus({ preventScroll: true });
    }, keyboard);
    await openKeyboard(page, keyboard);
    const problem = await field.evaluate(async (element, keyboard) => {
      let place = "";
      // Поле може ще їхати на своє місце: пів секунди людина цього й не помітить.
      for (const deadline = performance.now() + 500; ;) {
        await window.nextFrames();
        if (!element.isConnected) return null;
        const { left, top, bottom, width } = element.getBoundingClientRect();
        // Високе поле для нотаток може виходити за край: має бути видно його початок.
        const end = Math.min(bottom, top + 44);
        const above = document.elementFromPoint(left + Math.min(width / 2, 60), (top + end) / 2);
        const seen = top >= 0 && end <= window.innerHeight - keyboard + 1 && above?.parentElement?.contains(element);
        if (seen) return null;
        place = `${Math.round(top)}…${Math.round(end)}, видно до ${window.innerHeight - keyboard}`;
        if (performance.now() > deadline) break;
      }
      return `«${element.getAttribute("aria-label") ?? element.labels?.[0]?.textContent}» ${place}`;
    }, keyboard);
    if (problem) hidden.push(problem);
    await openKeyboard(page, 0);
  }
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  return hidden;
}

/** Телефон боком: текст і кнопки, які зайшли на місце вирізу камери чи заокруглених кутів. */
export const underCutout = (page: Page, cutout: number): Promise<string[]> =>
  page.evaluate((cutout) => {
    const found = new Set<string>();
    const outside = ({ left, right, top, bottom, width }: DOMRect): boolean =>
      width > 2 &&
      bottom > 0 &&
      top < window.innerHeight &&
      ((left < cutout - 1 && right > 0) || (right > window.innerWidth - cutout + 1 && left < window.innerWidth));
    const scrolls = (element: Element): boolean => {
      for (let box: Element | null = element; box; box = box.parentElement) {
        const { overflowX, clipPath } = getComputedStyle(box);
        if (overflowX === "auto" || overflowX === "scroll" || clipPath !== "none") {
          const { left, right } = box.getBoundingClientRect();
          return clipPath !== "none" || (left >= cutout - 1 && right <= window.innerWidth - cutout + 1);
        }
      }
      return false;
    };
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (texts.nextNode()) {
      const node = texts.currentNode;
      if (!node.nodeValue?.trim() || !node.parentElement?.checkVisibility() || scrolls(node.parentElement)) continue;
      range.selectNodeContents(node);
      if ([...range.getClientRects()].some(outside)) found.add(`«${node.nodeValue.trim().slice(0, 30)}»`);
    }
    for (const element of document.querySelectorAll("a, button, input, select, textarea"))
      if (element.checkVisibility() && !scrolls(element) && outside(element.getBoundingClientRect()))
        found.add(`<${element.tagName.toLowerCase()}> ${element.getAttribute("aria-label") ?? element.textContent}`);
    return [...found];
  }, cutout);

/**
 * Таблиця, яку доводиться прокручувати вбік: другорядні стовпці мають ховатися раніше. Той самий текст на іншому
 * комп'ютері буває ширшим на 1–3 %, тому таблиця, що вміщається впритул, теж не годиться.
 */
export const wideTable = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    for (const box of document.querySelectorAll("[data-slot=table-container]")) {
      const table = box.querySelector("table");
      if (!table?.checkVisibility()) continue;
      table.style.width = "0";
      const needed = table.offsetWidth;
      table.style.width = "";
      if (needed > box.clientWidth * 0.97) return `потрібно ${needed} із ${box.clientWidth}`;
    }
    return null;
  });

/** Темна тема відрізняється лише кольорами, тому в ній перевіряється контраст. */
export async function violations(page: Page, theme: "light" | "dark" = "light", within = "html"): Promise<string[]> {
  const axe = new AxeBuilder({ page }).include(within);
  const { violations: found } = await (
    theme === "dark"
      ? axe.withRules(["color-contrast"])
      : axe.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
  ).analyze();
  return found.flatMap(({ id, nodes }) =>
    nodes
      .slice(0, 3)
      .map((node) => `${id}: ${node.html.slice(0, 160)} (${node.any[0]?.message ?? node.all[0]?.message ?? ""})`),
  );
}
