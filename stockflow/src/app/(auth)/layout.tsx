import { Wordmark } from "@/components/brand";
import { KeyboardInset } from "@/components/shell/keyboard-inset";
import { NetworkStatus } from "@/components/shell/network-status";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <NetworkStatus />
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pt-[calc(env(safe-area-inset-top)+2.5rem)] pb-[calc(env(safe-area-inset-bottom)+var(--keyboard)+2rem)] sm:justify-center sm:pt-10">
        <Wordmark className="mb-8" />
        {children}
      </main>
      <KeyboardInset />
    </>
  );
}
