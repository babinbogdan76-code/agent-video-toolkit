import type { Metadata } from "next";
import { PageHeader, Stack } from "@/components/layout/page";
import { ChangePassword, ProfileName, Sessions } from "@/features/settings/profile";
import { requirePage } from "@/server/auth/context";
import { listSessions } from "@/server/auth/sessions";

export const metadata: Metadata = { title: "Профіль і безпека" };

export default async function ProfilePage() {
  const ctx = await requirePage();
  const sessions = await listSessions(ctx);
  return (
    <>
      <PageHeader title="Профіль і безпека" back={{ href: "/settings", label: "Налаштування" }} />
      <Stack className="lg:max-w-2xl">
        <ProfileName name={ctx.userName} email={ctx.userEmail} />
        <ChangePassword email={ctx.userEmail} />
        <Sessions sessions={sessions} timezone={ctx.settings.timezone} />
      </Stack>
    </>
  );
}
