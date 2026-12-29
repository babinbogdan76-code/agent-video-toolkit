interface Option {
  id: string;
  name: string;
}

/** Як у списках вибору назвати те, що вже прибрано в архів. */
export const archivedName = (name: string): string => `${name} (в архіві)`;

/**
 * Вибране раніше лишається у списку, навіть якщо відтоді потрапило в архів: інакше поле було б порожнім, хоча запис
 * і далі на нього посилається. Для нових записів архівного не пропонуємо.
 */
export const withSelected = <T extends Option>(options: readonly T[], selected: T | null | undefined): readonly T[] =>
  !selected || options.some((option) => option.id === selected.id)
    ? options
    : [...options, { ...selected, name: archivedName(selected.name) }];
