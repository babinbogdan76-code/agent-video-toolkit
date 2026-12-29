import type * as React from "react";
import { type SessionInfo, SessionProvider } from "@/components/session";
import { BottomNav } from "@/components/shell/bottom-nav";
import { DeviceCleanup } from "@/components/shell/device-cleanup";
import { FreshData } from "@/components/shell/fresh-data";
import { KeyboardInset } from "@/components/shell/keyboard-inset";
import { NetworkStatus } from "@/components/shell/network-status";
import { Sidebar } from "@/components/shell/sidebar";
import { UnreadProvider } from "@/components/shell/unread";

export function AppShell({
  session,
  unread,
  children,
}: {
  session: SessionInfo;
  unread: number;
  children: React.ReactNode;
}) {
  return (
    <SessionProvider value={session}>
      <UnreadProvider initial={unread}>
        <a
          href="#main"
          className="sr-only z-50 rounded-lg bg-primary px-4 py-3 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Перейти до вмісту
        </a>
        <Sidebar />
        <div className="px-safe lg:pl-64">
          <NetworkStatus />
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto min-h-dvh w-full max-w-[84rem] px-4 pb-[calc(var(--nav)+env(safe-area-inset-bottom)+var(--keyboard)+1.5rem)] outline-none sm:px-6 lg:px-8 lg:pt-5 lg:pb-10"
          >
            {children}
          </main>
        </div>
        <BottomNav />
        <KeyboardInset />
        <DeviceCleanup />
        <FreshData />
      </UnreadProvider>
    </SessionProvider>
  );
}
