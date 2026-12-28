import type { Metadata } from "next";
import Link from "next/link";
import { Notice } from "@/components/feedback/notice";
import { Button } from "@/components/ui/button";
import { AuthScreen } from "@/features/auth/auth-screen";
import { AcceptAsNewUser, AcceptInvitationButton, SignOutButton } from "@/features/auth/forms";
import { getSessionUser } from "@/server/auth/context";
import { findInvitation, hasAccount } from "@/server/auth/invitations";
import { AppError } from "@/server/errors";

export const metadata: Metadata = { title: "Запрошення" };

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const invitation = await findInvitation(token).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "NOT_FOUND") return error.message;
    throw error;
  });
  if (typeof invitation === "string") {
    return (
      <AuthScreen title="Запрошення не діє" footer={<Link href="/login">Перейти до входу</Link>}>
        <Notice kind="warning">{invitation}</Notice>
      </AuthScreen>
    );
  }

  const user = await getSessionUser();
  const title = "Вас запрошено до роботи";
  const path = `/invite/${token}`;
  if (user && user.email.toLowerCase() !== invitation.email) {
    return (
      <AuthScreen title={title}>
        <Notice kind="warning" className="mb-4">
          Запрошення надіслано на {invitation.email}, а ви увійшли як {user.email}. Вийдіть, щоб прийняти його.
        </Notice>
        <SignOutButton target={path} label="Вийти й продовжити" />
      </AuthScreen>
    );
  }
  const description = `Організація: ${invitation.organizationName}. Ваша роль: ${invitation.roleName.toLowerCase()}. Вхід за адресою ${invitation.email}.`;
  if (user) {
    return (
      <AuthScreen title={title} description={description}>
        <AcceptInvitationButton token={token} />
      </AuthScreen>
    );
  }
  if (await hasAccount(invitation.email)) {
    return (
      <AuthScreen title={title} description={`${description} Для цієї адреси вже є обліковий запис.`}>
        <Button asChild size="lg" className="w-full">
          <Link href={`/login?next=${encodeURIComponent(path)}`}>Увійти й приєднатися</Link>
        </Button>
      </AuthScreen>
    );
  }
  return (
    <AuthScreen title={title} description={description}>
      <AcceptAsNewUser token={token} email={invitation.email} />
    </AuthScreen>
  );
}
