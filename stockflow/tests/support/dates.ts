/** Сьогодні в часовому поясі тестових крамниць. За UTC між північчю та другою ночі в Києві ще триває вчора. */
export const today = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date());
