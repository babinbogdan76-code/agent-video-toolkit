/** Версія StockFlow: початок коміту, з якого її зібрано. На комп'ютері розробника: local. */
export const appVersion = (): string => process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) || "local";
