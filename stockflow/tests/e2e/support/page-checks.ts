import AxeBuilder from "@axe-core/playwright";
import type { ElementHandle, Page } from "@playwright/test";

declare global {
  interface Window {
    /** Чекає два кадри: після них видно, що застосунок зробив у відповідь на подію. */
    nextFrames: () => Promise<void>;
  }
}

/**
 * Вміст, ширший за екран або за своє вікно: ні сторінка, ні нижня панель не повинні прокручуватися вбік. Графікам
 * дається час перемалюватися.
 */
export const overflow = (page: Page): Promise<string | null> =>
  page.evaluate(async () => {
    const limit = document.documentElement.clientWidth;
    for (const panel of document.querySelectorAll('[class*="overflow-y-auto"]'))
      if (panel.scrollWidth > panel.clientWidth + 1)
        return `вікно прокручується вбік, ${panel.scrollWidth} > ${panel.clientWidth}: ${panel.textContent?.slice(0, 60)}`;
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
const brokenWords = (page: Page): Promise<string[]> =>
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
const cutText = (page: Page): Promise<string[]> =>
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
        // Назву можна скоротити трьома крапками, суму ні: обрізане число читається як інше.
        if (
          style.textOverflow === "ellipsis" &&
          box.scrollWidth > box.clientWidth &&
          /\d\s?[₴$€¥]/.test(node.nodeValue)
        ) {
          cut.add(`сума «${node.nodeValue.trim().slice(0, 40)}» із трьома крапками`);
          break;
        }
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

/**
 * Вміст, ширший за місце, яке дала йому картка чи рядок: він наїжджає на поля картки, хоч і не вилазить за її край.
 * Від'ємні відступи й прокручувані ряди роблять це навмисно.
 */
const sticksOut = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out = new Set<string>();
    const px = (value: string): number => parseFloat(value) || 0;
    /** На скільки пікселів прямокутник вийшов за місце для вмісту: рамка й поля елемента до нього не входять. */
    const excess = (box: DOMRect, parent: Element): number => {
      const style = getComputedStyle(parent);
      const place = parent.getBoundingClientRect();
      const right = place.right - px(style.paddingRight) - px(style.borderRightWidth);
      const left = place.left + px(style.paddingLeft) + px(style.borderLeftWidth);
      return place.width === 0 ? 0 : Math.max(box.right - right, left - box.left);
    };
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      const parent = element.parentElement;
      if (!parent || element instanceof SVGElement || parent.closest("svg, select") || !element.checkVisibility())
        continue;
      const own = getComputedStyle(element);
      const outer = getComputedStyle(parent);
      if (own.display.startsWith("inline") || outer.display.startsWith("inline") || own.display === "contents")
        continue;
      if (outer.display === "contents" || own.position === "absolute" || own.position === "fixed") continue;
      if (outer.overflowX !== "visible" || px(own.marginLeft) < 0 || px(own.marginRight) < 0) continue;
      const box = element.getBoundingClientRect();
      const over = excess(box, parent);
      if (box.width > 0 && over > 1.5)
        out.add(
          `«${element.textContent?.trim().slice(0, 30)}» <${element.tagName.toLowerCase()} class="${String(element.className).slice(0, 60)}"> на ${Math.round(over)}`,
        );
    }
    // Сам текст: рядок, якому заборонено переноситися, виходить за власний блок, а блок цього не показує.
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (texts.nextNode()) {
      const node = texts.currentNode;
      if (!node.nodeValue?.trim() || !node.parentElement?.checkVisibility()) continue;
      let block: Element = node.parentElement;
      while (["inline", "contents"].includes(getComputedStyle(block).display)) block = block.parentElement!;
      if (block.closest("svg, select") || getComputedStyle(block).overflowX !== "visible") continue;
      range.selectNodeContents(node);
      const over = excess(range.getBoundingClientRect(), block);
      if (over > 1.5) out.add(`рядок «${node.nodeValue.trim().slice(0, 30)}» на ${Math.round(over)}`);
    }
    return [...out];
  });

/** Текст поверх іншого тексту: завелика сума наїхала на назву. Панелі, закріплені над прокрученим вмістом, не рахуються. */
const overlappingText = (page: Page): Promise<string[]> =>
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
 * комп'ютері буває ширшим на 1–3 %, тому таблиця, що вміщається впритул, теж не годиться. У GitHub текст уже ширший
 * на ці 3 %, і запас там не потрібен.
 */
const wideTable = (page: Page): Promise<string | null> =>
  page.evaluate(
    (allowed) => {
      for (const box of document.querySelectorAll("[data-slot=table-container]")) {
        const table = box.querySelector("table");
        if (!table?.checkVisibility()) continue;
        table.style.width = "0";
        const needed = table.offsetWidth;
        table.style.width = "";
        if (needed > box.clientWidth * allowed) return `потрібно ${needed} із ${box.clientWidth}`;
      }
      return null;
    },
    process.env.CI ? 1 : 0.97,
  );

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

/** Усе, що псує розкладку на цій ширині екрана. Порожньо, коли сторінка чи вікно виглядають як задумано. */
export const layoutProblems = async (page: Page): Promise<string[]> => {
  const named = (name: string, found: (string | null)[]): string[] =>
    found.filter((one) => one !== null).map((one) => `${name}: ${one}`);
  return [
    ...named("ширше за екран", [await overflow(page)]),
    ...named("розірване слово", await brokenWords(page)),
    ...named("обрізаний текст", await cutText(page)),
    ...named("текст поверх тексту", await overlappingText(page)),
    ...named("ширше за своє місце", await sticksOut(page)),
    ...named("таблиця не вміщається", [await wideTable(page)]),
  ];
};
