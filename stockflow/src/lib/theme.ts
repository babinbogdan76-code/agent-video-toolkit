/** Тема інтерфейсу: як у системі або вибрана вручну. Зберігається на пристрої. */
export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_KEY = "stockflow-theme";
export const THEME_COLOR = { light: "#f1f3f5", dark: "#000000" } as const;

/** Виконується до першого малювання, щоб темна тема не блимала світлою. */
export const themeScript = `(function(){var d=false;try{var t=localStorage.getItem("${THEME_KEY}");d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches)}catch(e){}document.documentElement.classList.toggle("dark",d);var m=document.createElement("meta");m.name="theme-color";m.content=d?"${THEME_COLOR.dark}":"${THEME_COLOR.light}";document.head.appendChild(m)})()`;
