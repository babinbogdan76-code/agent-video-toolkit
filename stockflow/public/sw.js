/*
 * Service Worker StockFlow.
 *
 * Кешує лише незмінні статичні файли: код із хешем у назві, шрифт, іконки, сторінку «Немає інтернету».
 * Сторінки, відповіді API та фото ніколи не потрапляють у кеш, тому на пристрої не лишається ні цін,
 * ні фінансів, а застаріла цифра не видає себе за свіжу. Операції офлайн не виконуються і не відкладаються.
 */
// Змінили offline.html або іконки зі списку SHELL: підніміть версію, інакше на пристроях лишаться старі.
const CACHE = "stockflow-static-v1";
const OFFLINE = "/offline.html";
const SHELL = [OFFLINE, "/icons/icon.svg", "/icons/icon-192.png"];
const MAX_ENTRIES = 220;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => (await caches.match(OFFLINE)) ?? Response.error()));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request, event));
  }
});

async function cacheFirst(request, event) {
  const cache = await caches.open(CACHE);
  // Повторна спроба має в адресі ?attempt, але файл той самий.
  const file = new URL(request.url).pathname;
  const cached = await cache.match(file);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    const copy = response.clone();
    event.waitUntil(cache.put(file, copy).then(() => trim(cache)));
  }
  return response;
}

/** Після оновлень назви файлів змінюються. Найстаріші записи видаляються, щоб кеш не ріс безкінечно. */
async function trim(cache) {
  const keys = (await cache.keys()).filter((request) => !SHELL.includes(new URL(request.url).pathname));
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES)).map((request) => cache.delete(request)));
}
