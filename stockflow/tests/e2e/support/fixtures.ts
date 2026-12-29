import { type BrowserContext, type Page, type Request, test as base, expect } from "@playwright/test";
import { Shop, visitorHeaders } from "./shop";

/**
 * Повідомлення браузера про відповідь 4xx або обрив мережі: тести викликають їх навмисно.
 * Safari, на відміну від Chromium, ще й звітує про запит, який скасував перехід на іншу сторінку:
 * «Load failed» або «due to access control checks». Справжній збій завантаження видно в Chromium як «Failed to fetch».
 * Про модуль WebAssembly, який загубився в мережі, розпізнавач штрихкодів пише сам.
 */
const EXPECTED =
  /^Failed to load resource|Load failed$|due to access control checks\.?$|^wasm streaming compile failed: TypeError: Failed to fetch$|^falling back to ArrayBuffer instantiation$|fetching of the wasm failed\)?$/;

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

/**
 * Слід сторінки: фокус, набране і запити до API. Друкується лише для тесту, що впав: коли збій трапляється раз на сотню
 * запусків, саме з цього видно, чи помилилася людина в тесті, чи застосунок загубив набране.
 *
 * Якщо тест несподівано опинився на сторінці входу, а cookies немає жодної, впав мережевий процес рушія WebKit для Linux:
 * cookies він тримає лише в пам'яті, а перехід після цього завершується без помилки. На iPhone вони зберігаються на диску.
 */
async function trail(page: Page): Promise<() => Promise<string>> {
  type Step = [at: number, text: string];
  const requests: Step[] = [];
  const note = (request: Request, result: string): void => {
    const { pathname, search } = new URL(request.url());
    if (pathname.startsWith("/api/"))
      requests.push([
        Date.now(),
        `${request.method()} ${pathname}${search} ${result} ${(request.postData() ?? "").slice(0, 300)}`,
      ]);
  };
  page.on("request", (request) => note(request, "надіслано"));
  page.on("response", (response) => note(response.request(), String(response.status())));
  page.on("requestfailed", (request) => note(request, `обірвано: ${request.failure()?.errorText}`));
  await page.addInitScript(() => {
    const steps: Step[] = [];
    Object.assign(window, { trail: steps });
    for (const type of ["focusin", "focusout", "beforeinput", "input", "change", "click", "submit", "pageshow"])
      window.addEventListener(
        type,
        ({ target }) => {
          const element = target instanceof HTMLElement ? target : null;
          const name = element?.getAttribute("aria-label") ?? element?.innerText?.slice(0, 40) ?? "";
          const value = element instanceof HTMLInputElement ? ` = «${element.value}»` : "";
          steps.push([Date.now(), `${type} ${element?.tagName.toLowerCase() ?? ""} «${name}»${value}`]);
          if (steps.length > 80) steps.shift();
        },
        true,
      );
  });
  return async () => {
    const steps = await page.evaluate(() => (window as unknown as { trail?: Step[] }).trail ?? []).catch(() => []);
    const screen = await page
      .locator("body")
      .ariaSnapshot({ timeout: 2_000 })
      .catch(() => "сторінка вже закрита");
    const cookies = await page
      .context()
      .cookies()
      .catch(() => []);
    return [
      page.url(),
      `cookies: ${cookies.map(({ name }) => name).join(", ") || "жодної"}`,
      ...[...steps, ...requests.slice(-40)]
        .sort(([a], [b]) => a - b)
        .map(([at, text]) => `${new Date(at).toISOString().slice(11, 23)} ${text}`),
      screen.slice(0, 6_000),
    ].join("\n");
  };
}

/** Відвідувач без входу. */
export const guest = base.extend({
  extraHTTPHeaders: async ({}, provide) => provide(visitorHeaders()),
  page: async ({ page }, provide, testInfo) => {
    const problems = watch(page);
    const report = await trail(page);
    await provide(page);
    // Перехоплений запит може ще бути в дорозі. Завершений тест на нього не чекає, і підмінена відповідь уже нікому не потрібна.
    if (!page.isClosed()) await page.unrouteAll({ behavior: "ignoreErrors" });
    if (testInfo.status !== testInfo.expectedStatus) console.log(`Слід «${testInfo.title}»\n${await report()}`);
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

export const SCRIPTS = /\/_next\/static\/chunks\/.*\.js/;

/** Скрипти сторінки лишаються в дорозі, доки тест не дозволить їм дійти. */
export async function holdScripts(page: Page): Promise<() => void> {
  let arrive = (): void => undefined;
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(SCRIPTS, async (route) => {
    await arrived;
    await route.continue();
  });
  return arrive;
}

/** Застосунок запустився: React уже слухає кнопки. */
export const started = (page: Page): Promise<unknown> =>
  page.locator("html[data-started]").waitFor({ state: "attached" });

/**
 * Сторінка завантажилася і вже відповідає на дотики. Сервер спершу надсилає заготовку, і React міняє її на готовий вміст
 * не раніше, ніж за 300 мс, а на повільному комп'ютері навіть пізніше, ніж стихне мережа.
 */
export async function open(page: Page, path: string): Promise<void> {
  try {
    await page.goto(path);
  } catch (error) {
    if (!INTERRUPTED.test(String(error))) throw error;
    await page.waitForLoadState("networkidle");
    await page.goto(path);
  }
  await page.waitForLoadState("networkidle");
  await started(page);
  await expect(page.locator("[data-slot=loading-screen]")).toHaveCount(0);
}

/**
 * Чекає, доки застосунок дочитає свіжі дані сторінки. Викликайте до дії, яка їх просить.
 *
 * response.finished() тут не годиться: дочитавши відповідь, Next сам закриває потік. Chromium буває вважає такий запит
 * обірваним, і тоді finished() не завершується ніколи.
 */
export function refreshed(page: Page, path: string): Promise<Request> {
  const isRefresh = (request: Request): boolean => {
    const headers = request.headers();
    return new URL(request.url()).pathname === path && headers["rsc"] === "1" && !headers["next-router-prefetch"];
  };
  return Promise.race([page.waitForEvent("requestfinished", isRefresh), page.waitForEvent("requestfailed", isRefresh)]);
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
