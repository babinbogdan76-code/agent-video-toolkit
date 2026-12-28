import "server-only";
import { AppError } from "@/server/errors";

const MAX_WAITING = 10;

let waiting = 0;
let last: Promise<unknown> = Promise.resolve();

/**
 * Обробка фото, читання та запис файлів Excel забирають до кількох сотень мегабайтів пам'яті, а в застосунку її один
 * гігабайт. Тому такі дії виконуються по черзі: кілька завантажень одразу триватимуть довше, але не зупинять касу.
 */
export async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (waiting >= MAX_WAITING) {
    throw new AppError("RATE_LIMITED", "Зараз обробляються інші файли. Спробуйте за хвилину.", { retryAfter: 60 });
  }
  waiting += 1;
  const result = last.then(work);
  last = result.catch(() => undefined);
  try {
    return await result;
  } finally {
    waiting -= 1;
  }
}
