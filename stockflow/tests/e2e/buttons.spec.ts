import type { Page } from "@playwright/test";
import { test } from "./support/filled";
import { expect, isPhone, open } from "./support/fixtures";
import { brokenWords, cutText, overflow, violations } from "./support/page-checks";

/** Уже вибраний варіант не повинен нічого змінювати, тому його не натискаємо. */
const BUTTONS = "button:visible:enabled:not([aria-checked=true], [aria-pressed=true])";
const MENU_ITEMS = "[role^=menuitem]:visible";
const WINDOW = "[role=dialog], [role=alertdialog]";

/** Назви кнопок без чисел: сотня однакових рядків списку перевіряється одним натисканням. */
const names = (page: Page, selector: string): Promise<string[]> =>
  page
    .locator(selector)
    .evaluateAll((all) =>
      all.map((one) =>
        (one.getAttribute("aria-label") ?? (one as HTMLElement).innerText)
          .replace(/\s+/g, " ")
          .replace(/\d+/g, "#")
          .trim(),
      ),
    );

/** Рахує запити, переходи та вікна вибору файлу. */
function listen(page: Page): { events: number } {
  const seen = { events: 0 };
  for (const event of ["request", "filechooser", "framenavigated"])
    page.on(event as "request", () => void seen.events++);
  return seen;
}

/** Чи відбулося хоч щось: зміна на сторінці, запит, перехід або вибір файлу. Сам фокус на кнопці не рахується. */
async function press(page: Page, seen: { events: number }, selector: string, name: string): Promise<boolean> {
  const index = (await names(page, selector)).indexOf(name);
  const before = seen.events;
  await page.evaluate(() => {
    const seen = window as unknown as { changes: number };
    seen.changes = 0;
    // Фокус сам змінює tabindex, а стеження за клавіатурою пише її висоту в стиль <html>.
    const focusOnly = ({ target, attributeName }: MutationRecord): boolean =>
      attributeName === "tabindex" || (attributeName === "style" && target === document.documentElement);
    new MutationObserver((records) => {
      seen.changes += records.filter((record) => !focusOnly(record)).length;
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await page.locator(selector).nth(index).click();
  // Під час переходу на іншу сторінку стара вже не відповідає.
  const changed = (): Promise<boolean> =>
    page.evaluate(() => (window as unknown as { changes: number }).changes > 0).catch(() => true);
  for (const limit = Date.now() + 2_000; Date.now() < limit; await page.waitForTimeout(50))
    if (seen.events > before || (await changed())) return true;
  return false;
}

/** Вікно, яке відкрила кнопка: ціле на екрані, з цілими словами й назвами кнопок. */
async function windowProblems(page: Page): Promise<string[]> {
  const window = page.locator(WINDOW).filter({ visible: true }).last();
  const opened = await window.waitFor({ timeout: 300 }).then(
    () => true,
    () => false,
  );
  if (!opened) return [];
  await window.evaluate((element) => Promise.all(element.getAnimations().map(({ finished }) => finished)));
  const box = (await window.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  const outside = box.x < 0 || box.y < 0 || box.x + box.width > width + 1 || box.y + box.height > height + 1;
  return [
    ...(outside ? [`вікно за межами екрана: ${JSON.stringify(box)}`] : []),
    ...(await brokenWords(page)).map((word) => `розірване слово ${word}`),
    ...(await cutText(page)).map((text) => `обрізаний текст ${text}`),
    ...(await violations(page, "light", WINDOW)),
    ...[await overflow(page)].filter((wide) => wide !== null),
  ];
}

const PARTS = 6;
for (let part = 0; part < PARTS; part++) {
  test(`кожна кнопка щось робить, а її вікно вміщається, частина ${part + 1}`, async ({ page, filled }) => {
    test.setTimeout(150_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const seen = listen(page);
    // Найтісніший екран: iPhone SE або збільшений масштаб, на комп'ютері перша ширина з боковим меню.
    await page.setViewportSize(isPhone(page) ? { width: 320, height: 568 } : { width: 1024, height: 768 });
    const problems: Record<string, string[]> = {};
    for (const path of filled.paths.filter((_, index) => index % PARTS === part)) {
      // Меню застосунку однакове всюди: його кнопки перевіряються на головній.
      const buttons = path === "/" ? BUTTONS : `main ${BUTTONS}`;
      await open(page, path);
      const url = page.url();
      for (const name of new Set(await names(page, buttons))) {
        if (name.startsWith("Вийти")) continue;
        const check = async (label: string, reacted: boolean): Promise<void> => {
          const found = [...(reacted ? [] : ["нічого не робить"]), ...(await windowProblems(page))];
          if (found.length > 0) problems[`${path.replace(/[0-9a-f-]{36}/, ":id")} ${label}`] = found;
        };
        // Відкрите вікно, інша адреса або зникла кнопка: починаємо зі свіжої сторінки.
        const untouched = page.url() === url && (await page.locator(`${WINDOW}, [role=menu]`).count()) === 0;
        if (!untouched || !(await names(page, buttons)).includes(name)) await open(page, path);
        await check(name, await press(page, seen, buttons, name));
        for (const item of await names(page, MENU_ITEMS)) {
          if (item.startsWith("Вийти")) continue;
          await open(page, path);
          await press(page, seen, buttons, name);
          await check(`${name}, ${item}`, await press(page, seen, MENU_ITEMS, item));
        }
      }
    }
    expect(problems).toEqual({});
  });
}
