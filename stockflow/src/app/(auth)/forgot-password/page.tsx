import type { Metadata } from "next";
import Link from "next/link";
import { Notice } from "@/components/feedback/notice";
import { AuthScreen } from "@/features/auth/auth-screen";
import { ForgotPasswordForm } from "@/features/auth/forms";
import { isEmailConfigured } from "@/server/env";

export const metadata: Metadata = { title: "Відновлення пароля" };

export default function ForgotPasswordPage() {
  return (
    <AuthScreen
      title="Відновлення пароля"
      description={isEmailConfigured() ? "Надішлемо посилання, за яким ви створите новий пароль." : undefined}
      footer={<Link href="/login">Повернутися до входу</Link>}
    >
      {isEmailConfigured() ? (
        <ForgotPasswordForm />
      ) : (
        <Notice kind="warning" title="Листи ще не налаштовано">
          Працівнику посилання для нового пароля може створити власник: «Налаштування», «Користувачі». Власник відновлює
          доступ командою, описаною в README.md, розділ «Відновлення доступу».
        </Notice>
      )}
    </AuthScreen>
  );
}
