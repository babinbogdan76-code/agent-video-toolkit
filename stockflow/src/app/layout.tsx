import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { fixel } from "@/app/fonts";
import "@/app/globals.css";
import { ServiceWorker } from "@/components/shell/service-worker";
import { StartCheck } from "@/components/shell/start-check";
import { ThemeSync } from "@/components/shell/theme-sync";
import { Toaster } from "@/components/ui/toaster";
import { startScript } from "@/lib/start-script";
import { themeScript } from "@/lib/theme";
import { appVersion } from "@/server/version";

export const metadata: Metadata = {
  title: { default: "StockFlow", template: "%s | StockFlow" },
  description: "Облік товарів, складу, закупівель і продажів",
  applicationName: "StockFlow",
  appleWebApp: { capable: true, title: "StockFlow", statusBarStyle: "default" },
  // Safari не перетворює артикули та штрихкоди на телефонні номери.
  formatDetection: { telephone: false, date: false, address: false, email: false },
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "light dark",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="uk" className={fixel.variable} data-version={appVersion()} suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: startScript + themeScript }}
        />
      </head>
      <body>
        <ThemeSync />
        {children}
        <Toaster />
        <StartCheck />
        <ServiceWorker />
      </body>
    </html>
  );
}
