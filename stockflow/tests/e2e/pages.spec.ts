import { test } from "./support/filled";
import { expect, isPhone, open, watch } from "./support/fixtures";
import { brokenWords, cutText, overflow, overlappingText, violations, wideTable } from "./support/page-checks";
import { Shop } from "./support/shop";

/** Сторінки поділено на частини, щоб вони перевірялися паралельно. */
const PARTS = 4;
for (let part = 0; part < PARTS; part++) {
  for (const theme of ["light", "dark"] as const) {
    test(`${theme === "light" ? "доступність і ширина сторінок" : "контраст сторінок у темній темі"}, частина ${part + 1}`, async ({
      page,
      filled,
    }) => {
      test.setTimeout(90_000);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const problems: Record<string, unknown> = {};
      for (const path of filled.paths.filter((_, index) => index % PARTS === part)) {
        await open(page, path);
        await expect(page.locator("main h1").first(), path).toBeVisible();
        const found = await violations(page, theme);
        if (await page.locator("form:has([type=password]):not([method=post])").count())
          found.push("форма з паролем без method=post");
        for (const width of theme === "dark" ? [] : isPhone(page) ? [320, 375, 430, 768] : [1024, 1280, 1440]) {
          await page.setViewportSize({ width, height: 800 });
          const wide = await overflow(page);
          if (wide) found.push(`ширина ${width}: ${wide}`);
          const broken = await brokenWords(page);
          if (broken.length > 0) found.push(`ширина ${width}, розірвані слова: ${broken.join(", ")}`);
          const cut = await cutText(page);
          if (cut.length > 0) found.push(`ширина ${width}, обрізаний текст: ${cut.join(", ")}`);
          const overlapping = await overlappingText(page);
          if (overlapping.length > 0) found.push(`ширина ${width}, текст поверх тексту: ${overlapping.join(", ")}`);
          const table = await wideTable(page);
          if (table) found.push(`ширина ${width}, таблиця не вміщається: ${table}`);
        }
        if (theme === "light")
          await page.setViewportSize(isPhone(page) ? { width: 393, height: 852 } : { width: 1440, height: 900 });
        if (found.length > 0) problems[path.replace(/[0-9a-f-]{36}/, ":id")] = found;
      }
      expect(problems).toEqual({});
    });
  }
}

test("порожній облік: кожна сторінка пояснює, з чого почати", async ({ browser }) => {
  const shop = await Shop.create();
  const context = await browser.newContext({ storageState: await shop.http.storageState(), reducedMotion: "reduce" });
  const page = await context.newPage();
  const problems = watch(page);
  const found: Record<string, unknown> = {};
  for (const path of [
    "/",
    "/products",
    "/products/categories",
    "/sale",
    "/sales",
    "/returns",
    "/stock",
    "/stock/movements",
    "/inventory",
    "/purchases",
    "/purchases/new",
    "/suppliers",
    "/finance",
    "/expenses",
    "/reports",
    "/reports/categories",
    "/notifications",
  ]) {
    await open(page, path);
    const issues = [...(await violations(page)), await overflow(page)].filter(Boolean);
    const text = await page.locator("main").innerText();
    if (/NaN|Infinity|undefined|null|Invalid/.test(text))
      issues.push(`недоречний текст: ${text.match(/.{0,40}(NaN|Infinity|undefined|null|Invalid).{0,20}/)?.[0]}`);
    if (issues.length > 0) found[path] = issues;
  }
  expect(found).toEqual({});
  expect(problems).toEqual([]);
  await context.close();
});
