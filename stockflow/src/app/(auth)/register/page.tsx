import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Notice } from "@/components/feedback/notice";
import { AuthScreen } from "@/features/auth/auth-screen";
import { RegisterForm } from "@/features/auth/forms";
import { getSessionUser } from "@/server/auth/context";
import { isRegistrationOpen } from "@/server/auth/organization";

export const metadata: Metadata = { title: "Реєстрація" };

export default async function RegisterPage() {
  if (await getSessionUser()) redirect("/");
  const footer = (
    <>
      Вже маєте обліковий запис? <Link href="/login">Увійдіть</Link>
    </>
  );
  if (!(await isRegistrationOpen())) {
    return (
      <AuthScreen title="Реєстрацію закрито" footer={footer}>
        <Notice>Власник цього StockFlow додає людей сам. Попросіть його надіслати вам запрошення.</Notice>
      </AuthScreen>
    );
  }
  return (
    <AuthScreen
      title="Створіть облік"
      description="Ви станете власником: матимете повний доступ і зможете запросити працівників."
      footer={footer}
    >
      <RegisterForm />
    </AuthScreen>
  );
}
