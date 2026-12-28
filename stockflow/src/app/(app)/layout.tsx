import { after } from "next/server";
import { AppShell } from "@/components/shell/app-shell";
import { requirePage } from "@/server/auth/context";
import { listOrganizations } from "@/server/auth/sessions";
import { withTenant } from "@/server/db/tenant";
import { maintenanceInBackground } from "@/server/services/maintenance";
import { unreadCount } from "@/server/services/notifications";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requirePage();
  const [organizations, unread] = await Promise.all([listOrganizations(ctx.userId), withTenant(ctx.tenantId, (tx) => unreadCount(tx, ctx))]);
  after(maintenanceInBackground(ctx));

  return (
    <AppShell
      unread={unread}
      session={{
        userId: ctx.userId,
        userName: ctx.userName,
        userEmail: ctx.userEmail,
        tenantId: ctx.tenantId,
        organizationName: ctx.organizationName,
        roleKey: ctx.roleKey,
        roleName: ctx.roleName,
        permissions: [...ctx.permissions],
        currency: ctx.settings.baseCurrency,
        timezone: ctx.settings.timezone,
        organizations,
      }}
    >
      {children}
    </AppShell>
  );
}
