import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { OrganizationForm } from "@/features/settings/organization-form";
import { otherTimezones } from "@/lib/timezones";
import { requirePage } from "@/server/auth/context";

export const metadata: Metadata = { title: "Організація" };

export default async function OrganizationPage() {
  const ctx = await requirePage("settings.manage");
  return (
    <>
      <PageHeader title="Організація" back={{ href: "/settings", label: "Налаштування" }} />
      <OrganizationForm
        values={{
          name: ctx.organizationName,
          timezone: ctx.settings.timezone,
          allowNegativeStock: ctx.settings.allowNegativeStock,
        }}
        timezones={otherTimezones()}
        owner={ctx.roleKey === "OWNER"}
      />
    </>
  );
}
