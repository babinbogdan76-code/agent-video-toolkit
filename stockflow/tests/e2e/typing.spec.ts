import { type Page, test as base } from "@playwright/test";
import { test } from "./support/filled";
import { expect, open } from "./support/fixtures";
import { hiddenFields, overflow, underCutout, zoomingFields } from "./support/page-checks";
import { addToCart, openCheckout } from "./support/sale";

/**
 * Клавіатура iPhone забирає майже половину екрана, а на неї стає панель із кнопками. Поле, у яке людина пише, мусить
 * лишатися видимим: і на найменшому екрані, і коли телефон повернуто боком.
 */
const SCREENS = [
  { name: "iPhone SE", width: 375, height: 667, keyboard: 260, cutout: 0 },
  { name: "iPhone 15 боком", width: 852, height: 393, keyboard: 208, cutout: 59 },
];

/** Телефон боком: виріз камери займає край екрана. Удавати його вміє лише Chromium. */
const turn = async (page: Page, side: number): Promise<number> => {
  if (!side || test.info().project.name !== "phone") return 0;
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { left: side, leftMax: side, right: side, rightMax: side, bottom: 21, bottomMax: 21 },
  });
  return side;
};

for (const { name, width, height, keyboard, cutout } of SCREENS) {
  base.describe(name, () => {
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: "reduce" } });

    for (const part of [1, 2, 3])
      test(`сторінки, частина ${part} з 3: поле, у яке пишуть, видно над клавіатурою`, async ({ page, filled }) => {
        const side = await turn(page, cutout);
        const found: Record<string, string[]> = {};
        for (const path of filled.paths.filter((_, index) => index % 3 === part - 1)) {
          await open(page, path);
          const problems = [...(await hiddenFields(page, keyboard)), ...(await zoomingFields(page))];
          if (side) problems.push(...(await underCutout(page, side)));
          const wide = await overflow(page);
          if (wide) problems.push(wide);
          if (problems.length > 0) found[path.replace(/[0-9a-f-]{36}/, ":id")] = problems;
        }
        expect(found).toEqual({});
      });

    test("панелі знизу: поле, у яке пишуть, видно над клавіатурою", async ({ page, filled }) => {
      test.setTimeout(60_000);
      const side = await turn(page, cutout);
      const found: Record<string, string[]> = {};
      const sheet = page.getByRole("dialog");
      const check = async (title: string): Promise<void> => {
        await expect(sheet).toBeVisible();
        const problems = [...(await hiddenFields(page, keyboard, "[role=dialog]")), ...(await zoomingFields(page))];
        if (side) problems.push(...(await underCutout(page, side)));
        if (problems.length > 0) found[title] = problems;
      };
      for (const path of ["/products?add=1", "/expenses?add=1", "/inventory?add=1"]) {
        await open(page, path);
        await check(path);
      }
      for (const [path, button] of [
        ["/suppliers", "Додати постачальника"],
        ["/settings/warehouses", "Додати склад"],
        ["/products/categories", "Додати категорію"],
      ] as const) {
        await open(page, path);
        await page.getByRole("button", { name: button }).click();
        await check(path);
      }
      await open(
        page,
        filled.paths.find((path) => /^\/inventory\/[^/]+$/.test(path))!,
      );
      await page
        .getByRole("button", { name: /Глечик керамічний/ })
        .first()
        .click();
      await check("кількість під час інвентаризації");
      await open(page, "/sale");
      await addToCart(page, "Чашка");
      await openCheckout(page);
      await page.getByRole("button", { name: "Знижка на чек" }).click();
      await page.getByRole("button", { name: "Коментар" }).click();
      await check("чек");
      expect(found).toEqual({});
    });
  });
}
