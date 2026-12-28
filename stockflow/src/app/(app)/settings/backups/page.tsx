import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { PageHeader } from "@/components/layout/page";
import { Backups } from "@/features/settings/backups";
import { requirePage } from "@/server/auth/context";
import { canManageBackups, listBackups } from "@/server/backup/backups";

export const metadata: Metadata = { title: "Резервні копії" };

export default async function BackupsPage() {
  const ctx = await requirePage("settings.manage");
  if (!(await canManageBackups(ctx))) forbidden();
  return (
    <>
      <PageHeader title="Резервні копії" back={{ href: "/settings", label: "Налаштування" }} />
      <Backups list={await listBackups(ctx)} timezone={ctx.settings.timezone} />
    </>
  );
}
