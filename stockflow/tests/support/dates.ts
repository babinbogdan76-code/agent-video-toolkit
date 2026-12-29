import { localDate } from "@/lib/format";

/** Сьогодні в часовому поясі тестових крамниць. За UTC між північчю та другою ночі в Києві ще триває вчора. */
export const today = (): string => localDate(new Date(), "Europe/Kyiv");
