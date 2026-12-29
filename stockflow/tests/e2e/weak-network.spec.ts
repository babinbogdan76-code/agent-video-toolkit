import { expect, open, test } from "./support/fixtures";

// Запити через Service Worker тест обірвати не може.
test.use({ serviceWorkers: "block" });

test("бібліотека графіків загубилася: числа лишаються на екрані, а графіки з'являються з наступної спроби", async ({
  page,
  shop,
}) => {
  await shop.sell(await shop.product({ name: "Кава мелена", price: "150" }), "2");
  // Сторінка відкривається без перешкод, а все, що вона просить потім, губиться.
  const own = new Set((await (await page.request.get("/")).text()).match(/\/_next\/static\/chunks\/[^"\\]*\.js/g));
  await page.route("**/_next/static/chunks/*.js", (route) =>
    own.has(new URL(route.request().url()).pathname) ? route.continue() : route.abort(),
  );
  await open(page, "/");
  const failed = page.getByText("Графік не завантажився");
  await expect(failed.first()).toBeVisible();
  await expect(page.getByText("300 ₴").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("button", { name: /^Таблиця: Виручка/ }).click();
  await expect(page.getByRole("table").getByText("300 ₴")).toBeVisible();
  await page.getByRole("button", { name: /^Графік: Виручка/ }).click();
  await expect(failed).toHaveCount(await page.getByRole("button", { name: /^Таблиця:/ }).count());

  await page.unroute("**/_next/static/chunks/*.js");
  await page.getByRole("button", { name: "Спробувати ще раз" }).first().click();
  // Одного натискання досить для всіх графіків сторінки.
  await expect(failed).toHaveCount(0);
  await expect(page.locator("main .recharts-surface").first()).toBeVisible();
});
