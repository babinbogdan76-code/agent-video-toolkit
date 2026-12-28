import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { NotificationSettings } from "@/features/settings/notification-settings";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";

export const metadata: Metadata = { title: "Налаштування сповіщень" };

export default async function NotificationSettingsPage() {
  const ctx = await requirePage("settings.manage");
  const values = await withTenant(ctx.tenantId, (tx) =>
    tx.settings.findFirstOrThrow({
      select: {
        notifyLowStock: true,
        notifyOutOfStock: true,
        notifySlowMoving: true,
        notifyPurchases: true,
        notifyInventory: true,
        notifyFailures: true,
        notifySystem: true,
        reminderFrequency: true,
        slowMovingDays: true,
      },
    }),
  );
  return (
    <>
      <PageHeader title="Сповіщення" back={{ href: "/settings", label: "Налаштування" }} />
      <NotificationSettings values={values} />
    </>
  );
}
