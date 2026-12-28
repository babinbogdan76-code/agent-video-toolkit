import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "StockFlow",
    short_name: "StockFlow",
    description: "Облік товарів, складу, закупівель і продажів",
    lang: "uk",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f1f3f5",
    theme_color: "#f1f3f5",
    categories: ["business", "finance", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Продаж", url: "/sale", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Товари", url: "/products", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
