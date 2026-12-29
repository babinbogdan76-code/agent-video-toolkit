let typedOn: string | null = null;

/** Людина щось увела на цій сторінці. */
export const noteTyped = (): void => {
  typedOn = window.location.pathname;
};
/** Операцію проведено або форму збережено. */
export const noteSaved = (): void => {
  typedOn = null;
};
/** На сторінці може бути введене, якого ще ніде не збережено. */
export const hasUnsaved = (): boolean => typedOn === window.location.pathname;
