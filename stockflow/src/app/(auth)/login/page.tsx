import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthScreen } from "@/features/auth/auth-screen";
import { LoginForm } from "@/features/auth/forms";
import { safeNext } from "@/features/auth/next-path";
import { getSessionUser } from "@/server/auth/context";
import { isRegistrationOpen } from "@/server/auth/organization";

export const metadata: Metadata = { title: "Вхід" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const next = safeNext((await searchParams).next);
  if (await getSessionUser()) redirect(next);
  const registration = await isRegistrationOpen();
  return (
    <AuthScreen
      title="Вхід"
      footer={
        registration ? (
          <>
            Ще не маєте обліку? <Link href="/register">Створіть його</Link>
          </>
        ) : undefined
      }
    >
      <LoginForm next={next} />
      <p className="mt-4 text-center">
        <Link
          href="/forgot-password"
          className="inline-flex min-h-11 items-center px-3 text-sm font-medium underline underline-offset-4"
        >
          Не пам&apos;ятаю пароль
        </Link>
      </p>
    </AuthScreen>
  );
}
