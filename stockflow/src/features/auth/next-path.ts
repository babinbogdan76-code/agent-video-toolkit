/** Куди повернутися після входу. Приймається лише сторінка цього застосунку, а не чужа адреса. */
export function safeNext(value: string | string[] | undefined): string {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  try {
    const base = "https://stockflow.invalid";
    const url = new URL(value, base);
    return url.origin === base && !url.pathname.startsWith("/api/") && !url.pathname.startsWith("/login")
      ? url.pathname + url.search
      : "/";
  } catch {
    return "/";
  }
}
