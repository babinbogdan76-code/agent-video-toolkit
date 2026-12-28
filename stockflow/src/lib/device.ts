/** Ключі даних, які застосунок тримає на пристрої. Під час виходу вони видаляються. */
export const DEVICE_PREFIX = "stockflow:";

export function clearDeviceData(): void {
  for (const storage of [localStorage, sessionStorage]) {
    for (const key of Object.keys(storage)) if (key.startsWith(DEVICE_PREFIX)) storage.removeItem(key);
  }
}
