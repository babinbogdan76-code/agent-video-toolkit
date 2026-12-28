import { type BrowserContext, type Page, test as base, expect } from "@playwright/test";
import { Shop, visitorHeaders } from "./shop";

/**
 * Повідомлення браузера про відповідь 4xx або обрив мережі: тести викликають їх навмисно.
 * Safari, на відміну від Chromium, ще й звітує про запит, який скасував перехід на іншу сторінку:
 * «Load failed» або «due to access control checks». Справжній збій завантаження видно в Chromium як «Failed to fetch».
 */
const EXPECTED = /^Failed to load resource|Load failed$|due to access control checks\.?$/;

/** Збирає помилки сторінки. Зокрема тут видно порушення політики вмісту (CSP) і збої гідрації React. */
export function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !EXPECTED.test(message.text())) problems.push(message.text());
  });
  page.on("pageerror", (error) => {
    if (!EXPECTED.test(error.message)) problems.push(error.message);
  });
  page.on("response", (response) => {
    if (response.status() >= 500) problems.push(`${response.status()} ${response.url()}`);
  });
  return problems;
}

/** Відвідувач без входу. */
export const guest = base.extend({
  extraHTTPHeaders: async ({}, provide) => provide(visitorHeaders()),
  page: async ({ page }, provide) => {
    const problems = watch(page);
    await provide(page);
    expect(problems, "помилки на сторінці").toEqual([]);
  },
});

/** Власник нової крамниці, який уже увійшов. */
export const test = guest.extend<{ shop: Shop }>({
  shop: async ({}, provide) => {
    const shop = await Shop.create();
    await provide(shop);
    await shop.http.dispose();
  },
  storageState: async ({ shop }, provide) => provide(await shop.http.storageState()),
});

/** Так WebKit відповідає на адресу, введену, поки застосунок ще сам переходить на іншу сторінку. */
const INTERRUPTED = /interrupted by another navigation|WebKit encountered an internal error/;

/** Сторінка завантажилася, а React уже слухає кнопки. */
export async function open(page: Page, path: string): Promise<void> {
  try {
    await page.goto(path);
  } catch (error) {
    if (!INTERRUPTED.test(String(error))) throw error;
    await page.waitForLoadState("networkidle");
    await page.goto(path);
  }
  await page.waitForLoadState("networkidle");
}

export const isPhone = (page: Page): boolean => (page.viewportSize()?.width ?? 0) < 1024;

export async function cachedUrls(context: BrowserContext): Promise<string[]> {
  return context.pages()[0]!.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys())
      for (const request of await (await caches.open(name)).keys()) urls.push(new URL(request.url).pathname);
    return urls;
  });
}

export { expect };
