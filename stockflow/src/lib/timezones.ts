/** Часові пояси, які найчастіше потрібні. Решту список показує під назвами IANA. */
export const COMMON_TIMEZONES: readonly (readonly [string, string])[] = [
  ["Europe/Kyiv", "Київ"],
  ["Europe/Warsaw", "Варшава"],
  ["Europe/Prague", "Прага"],
  ["Europe/Berlin", "Берлін"],
  ["Europe/London", "Лондон"],
  ["Europe/Istanbul", "Стамбул"],
  ["Asia/Shanghai", "Пекін, Шанхай"],
  ["America/New_York", "Нью-Йорк"],
];

export function otherTimezones(): string[] {
  const common = new Set(COMMON_TIMEZONES.map(([zone]) => zone));
  return Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "Europe/Kiev" && !common.has(zone));
}
