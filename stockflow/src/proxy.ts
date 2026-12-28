import { type NextRequest, NextResponse } from "next/server";

/** Сторінки, доступні без входу. */
const PUBLIC = /^\/(login|register|forgot-password|reset-password|invite)(\/|$)/;
const SESSION_COOKIES = ["stockflow.session_token", "__Secure-stockflow.session_token"];

/**
 * Дві речі для кожної сторінки: політика вмісту з одноразовим кодом (сторонній скрипт не виконається)
 * і швидке перенаправлення гостя на вхід із запам'ятовуванням адреси. Це лише зручність: справжню перевірку
 * сеансу, членства і дозволів виконує сервер на кожній сторінці та в кожному запиті до API.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (!PUBLIC.test(pathname) && !SESSION_COOKIES.some((name) => request.cookies.has(name))) {
    const login = new URL("/login", request.url);
    if (pathname !== "/") login.searchParams.set("next", pathname + search);
    return NextResponse.redirect(login);
  }

  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce, request);
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  // Щоб після входу повернути користувача туди, куди він ішов.
  headers.set("x-path", pathname + search);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  return response;
}

function contentSecurityPolicy(nonce: string, request: NextRequest): string {
  const development = process.env.NODE_ENV === "development";
  const secure = (request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol).startsWith("https");
  return [
    "default-src 'self'",
    // wasm-unsafe-eval дозволяє лише WebAssembly (розпізнавання штрихкодів), а не eval.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${development ? " 'unsafe-eval'" : ""}`,
    // Бібліотеки діалогів і графіків задають розміри через атрибут style.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(secure ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export const config = {
  matcher: [
    {
      source:
        "/((?!api/|_next/static|_next/image|icons/|sw\\.js|offline\\.html|manifest\\.webmanifest|favicon\\.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
