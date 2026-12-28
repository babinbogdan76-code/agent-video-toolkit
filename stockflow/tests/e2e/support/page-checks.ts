import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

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

/** Темна тема відрізняється лише кольорами, тому в ній перевіряється контраст. */
export async function violations(page: Page, theme: "light" | "dark" = "light"): Promise<string[]> {
  const axe = new AxeBuilder({ page });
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
