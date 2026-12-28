import type { Metadata } from "next";
import Link from "next/link";
import { Notice } from "@/components/feedback/notice";
import { AuthScreen } from "@/features/auth/auth-screen";
import { ResetPasswordForm } from "@/features/auth/forms";

export const metadata: Metadata = { title: "Новий пароль" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const { token } = await searchParams;
  return (
    <AuthScreen title="Новий пароль" footer={<Link href="/login">Повернутися до входу</Link>}>
      {typeof token === "string" && token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <Notice kind="danger">Посилання неповне. Відкрийте його з листа ще раз або запросіть нове.</Notice>
      )}
    </AuthScreen>
  );
}
