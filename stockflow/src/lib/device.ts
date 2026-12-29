/** Ключі даних, які застосунок тримає на пристрої. Під час виходу вони видаляються. */
export const DEVICE_PREFIX = "stockflow:";

export function clearDeviceData(): void {
  for (const storage of [localStorage, sessionStorage]) {
    for (const key of Object.keys(storage)) if (key.startsWith(DEVICE_PREFIX)) storage.removeItem(key);
  }
}

/** Safari у приватному режимі та переповнене сховище кидають помилку: тоді дані живуть лише до закриття сторінки. */
export const readDevice = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

export const deviceKeys = (prefix: string): string[] => {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(prefix));
  } catch {
    return [];
  }
};

export const writeDevice = (key: string, value: string | null): void => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // сховище недоступне
  }
};
