import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Notice } from "@/components/feedback/notice";
import { AuthScreen } from "@/features/auth/auth-screen";
import { OrganizationForm, SignOutButton } from "@/features/auth/forms";
import { getContext, getSessionUser } from "@/server/auth/context";
import { isRegistrationOpen } from "@/server/auth/organization";

export const metadata: Metadata = { title: "Організація" };

/** Користувач увійшов, але не належить до жодної організації. */
export default async function WelcomePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (await getContext()) redirect("/");
  if (await isRegistrationOpen()) {
    return (
      <AuthScreen title={`Вітаємо, ${user.name}`} description="Створіть організацію, щоб почати облік.">
        <OrganizationForm />
      </AuthScreen>
    );
  }
  return (
    <AuthScreen title="Немає доступу до організації">
      <Notice className="mb-4">
        Ви увійшли як {user.email}, але вас не додано до жодної організації або доступ вимкнено. Попросіть власника
        надіслати запрошення.
      </Notice>
      <SignOutButton />
    </AuthScreen>
  );
}
