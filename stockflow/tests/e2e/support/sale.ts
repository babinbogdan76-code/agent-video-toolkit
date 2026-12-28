import { type Page, expect } from "@playwright/test";
import { isPhone } from "./fixtures";

/** Поле пошуку товару: на телефоні воно в шапці, на комп'ютері в основній колонці. */
export const productSearch = (page: Page) =>
  page.getByRole("combobox", { name: /^Назва, артикул/ }).filter({ visible: true });

export async function addToCart(page: Page, name: string): Promise<void> {
  await productSearch(page).fill(name);
  await page.getByRole("option", { name }).first().click();
}

/** На телефоні чек відкривається знизу, на комп'ютері завжди видно праворуч. */
export async function openCheckout(page: Page): Promise<void> {
  if (isPhone(page)) await page.getByRole("button", { name: "До оплати" }).click();
  await expect(confirmButton(page)).toBeVisible();
}

export const confirmButton = (page: Page) => page.getByRole("button", { name: "Провести продаж" });
export const receipt = (page: Page) => page.getByRole("dialog", { name: "Продаж проведено" });
