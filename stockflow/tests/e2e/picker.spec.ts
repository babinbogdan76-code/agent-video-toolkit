import type { Page, Route } from "@playwright/test";
import { expect, open, test } from "./support/fixtures";
import { suggestions } from "./support/pick";
import { productSearch } from "./support/sale";

/**
 * Підказки оновлюються, поки палець летить до рядка. Дотик не повинен ні загубитися, ні вибрати сусідній товар:
 * у касі це означало б продати не те.
 */
const options = (page: Page) => suggestions(page).getByRole("option");
const names = async (page: Page): Promise<string[]> =>
  options(page).evaluateAll((rows) => rows.map((row) => /Миска (глибока|мала)/.exec(row.textContent ?? "")![0]));
const center = async (page: Page, index: number): Promise<[number, number]> => {
  const box = (await options(page).nth(index).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
};

/** Затримує відповідь на пошук саме цього тексту, доки її не відпустять. */
async function hold(page: Page, text: string): Promise<{ asked: Promise<void>; release: () => Promise<void> }> {
  let caught: (route: Route) => void;
  const request = new Promise<Route>((resolve) => (caught = resolve));
  await page.route(
    (url) => url.pathname === "/api/catalog/search" && url.searchParams.get("q") === text,
    (route) => caught(route),
  );
  return {
    asked: request.then(() => undefined),
    release: async () => {
      const answered = page.waitForResponse((response) => new URL(response.url()).searchParams.get("q") === text);
      await (await request).continue();
      await (await answered).finished();
    },
  };
}

test("список оновився під натиснутим пальцем: вибрано той товар, на який натиснули", async ({ page, shop }) => {
  for (const name of ["Миска глибока", "Миска мала"]) await shop.product({ name });
  await open(page, "/stock/operation?type=WRITE_OFF");
  const field = page.getByRole("combobox", { name: "Знайти товар і додати" });
  await field.fill("Миска");
  await expect(suggestions(page)).toHaveAttribute("aria-busy", "false");
  // Другий рядок стане першим, а перший зникне: під пальцем опиниться порожнє місце.
  const wanted = (await names(page))[1]!;
  await options(page).nth(1).scrollIntoViewIfNeeded();
  const search = await hold(page, wanted);
  await field.fill(wanted);
  await search.asked;
  await page.mouse.move(...(await center(page, 1)));
  await page.mouse.down();
  await search.release();
  await page.waitForTimeout(100);
  await page.mouse.up();
  await expect(page.getByRole("textbox", { name: `Кількість: ${wanted}` })).toBeVisible();
  await expect(suggestions(page), "після вибору список закрито").toHaveCount(0);
});

test("рядки помінялися місцями просто перед дотиком: сусідній товар у чек не потрапляє", async ({ page, shop }) => {
  for (const name of ["Миска глибока", "Миска мала"]) await shop.product({ name });
  await open(page, "/sale");
  const field = productSearch(page);
  await field.fill("Миска");
  await expect(suggestions(page)).toHaveAttribute("aria-busy", "false");
  const [first, second] = await names(page);
  const places = [await center(page, 0), await center(page, 1)];
  // Далі час на сторінці стоїть, тож «щойно» не залежить від швидкості комп'ютера.
  await page.clock.install();
  const search = await hold(page, second!);
  await field.fill(second!);
  await search.asked;
  await page.clock.pauseAt(Date.now() + 2_000);
  await search.release();
  await expect(options(page)).toHaveCount(1);

  // Палець летів до «Миска глибока», а там уже інший товар. Другого рядка немає, під ним товари зі списку «Часто купують».
  for (const place of places) await page.mouse.click(...place);
  await expect(suggestions(page), "список лишився відкритим").toBeVisible();
  await expect(page.getByRole("button", { name: "До оплати" }), "у чек нічого не додано").toHaveCount(0);

  await page.clock.runFor(400);
  await page.clock.resume();
  await expect(suggestions(page)).toHaveAttribute("aria-busy", "false");
  await options(page).first().click();
  await page.getByRole("button", { name: "До оплати" }).click();
  await expect(page.getByRole("dialog").getByText(second!)).toBeVisible();
  await expect(page.getByRole("dialog").getByText(first!)).toHaveCount(0);
});

test("клавіатура не закриває підказки: поле піднімається під шапку, а список закінчується над клавіатурою", async ({
  page,
  shop,
}) => {
  for (let index = 1; index <= 8; index += 1) await shop.product({ name: `Миска ${index}` });
  await open(page, "/stock/operation?type=WRITE_OFF");
  const field = page.getByRole("combobox", { name: "Знайти товар і додати" });
  // Емулятор не має клавіатури. На iPhone вона забирає нижню частину вікна, і браузер повідомляє про це так само.
  const keyboard = 282;
  await field.focus();
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { configurable: true, get: () => window.innerHeight - height });
    viewport.dispatchEvent(new Event("resize"));
  }, keyboard);
  const visible = page.viewportSize()!.height - keyboard;
  await expect(options(page)).toHaveCount(8);
  await expect(async () => {
    const header = (await page.locator("header").first().boundingBox())!;
    const input = (await field.boundingBox())!;
    const list = (await suggestions(page).locator("..").boundingBox())!;
    expect(input.y, "поле одразу під шапкою").toBeGreaterThanOrEqual(header.y + header.height);
    expect(input.y).toBeLessThan(header.y + header.height + 40);
    expect(list.y + list.height, "список закінчується над клавіатурою").toBeLessThanOrEqual(visible);
    expect(list.height, "видно щонайменше три товари").toBeGreaterThan(180);
  }).toPass();
  await options(page).nth(2).click();
  await expect(page.getByRole("textbox", { name: /^Кількість: Миска/ })).toBeVisible();
});
