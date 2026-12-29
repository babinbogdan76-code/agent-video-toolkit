/** Повідомлення, що застосунок не запустився. */
export const NOT_STARTED_ID = "not-started";

/**
 * Виконується раніше за решту скриптів і не залежить від них. Написаний без нових можливостей мови: його має зрозуміти
 * й браузер, для якого застосунок уже надто новий.
 *
 * 1. Сторінку видно ще до того, як вона оживе. Форму, надіслану цієї миті, браузер відправив би сам, і введене, зокрема
 *    пароль, опинилося б в адресі сторінки та в журналах. Тому натискання лише запам'ятовується на самій формі.
 * 2. Скрипти та стилі, які загубилися в поганій мережі, довантажуються самі. Адреса щоразу трохи інша: Safari пам'ятає
 *    невдачу й тієї самої не просить навіть після оновлення сторінки. Щойно завантаження почалося, скрипту повертається
 *    справжня адреса, бо саме за нею Next упізнає свій файл. Чужий скрипт, який зупинила політика безпеки, другої
 *    спроби не отримує.
 * 3. Якщо застосунок так і не запустився, людина бачить пояснення, а не кнопки, які не відповідають.
 */
export const startScript = `(function () {
  var PAUSES = [500, 1000, 2000, 4000, 8000];
  function explain() {
    var notice = document.getElementById("${NOT_STARTED_ID}");
    if (notice) notice.hidden = false;
  }
  addEventListener("submit", function (event) {
    event.preventDefault();
    event.target.setAttribute("data-pressed", "");
  }, true);
  addEventListener("error", function (event) {
    var lost = event.target;
    var key = lost.tagName === "SCRIPT" ? "src" : lost.tagName === "LINK" && lost.rel === "stylesheet" ? "href" : "";
    var address = (key && lost.getAttribute(key) || "").split("?")[0];
    if (address.indexOf("/_next/static/") !== 0 || lost.onerror) return;
    var attempt = lost.attempt || 0;
    if (attempt === PAUSES.length) return explain();
    event.stopImmediatePropagation();
    setTimeout(function () {
      var next = document.createElement(lost.tagName);
      next.attempt = attempt + 1;
      if (key === "href") next.rel = "stylesheet";
      next.setAttribute(key, address + "?attempt=" + next.attempt);
      document.head.appendChild(next);
      if (key === "src") next.setAttribute(key, address);
    }, PAUSES[attempt]);
  }, true);
  addEventListener("load", function () {
    setTimeout(function () {
      if (!document.documentElement.hasAttribute("data-started")) explain();
    }, 5000);
  });
})();`;
