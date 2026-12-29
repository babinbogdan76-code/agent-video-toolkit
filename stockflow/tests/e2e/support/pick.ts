import { type Locator, type Page, expect } from "@playwright/test";

export const suggestions = (page: Page): Locator => page.getByRole("listbox", { name: "Знайдені товари" });

/** Вибирає товар у підказках так, як людина: коли список уже оновився і заспокоївся. */
export async function pickProduct(
  page: Page,
  name: string,
  field: Locator = page.getByRole("combobox", { name: "Знайти товар і додати" }),
): Promise<void> {
  await field.fill(name);
  await expect(suggestions(page)).toHaveAttribute("aria-busy", "false");
  await suggestions(page).getByRole("option", { name }).first().click();
}
