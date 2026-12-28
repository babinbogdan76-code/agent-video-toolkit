import type { Metadata } from "next";
import { z } from "zod";
import { Notice } from "@/components/feedback/notice";
import { PageHeader } from "@/components/layout/page";
import { LinkPills } from "@/components/list/pills";
import { RolePermissions } from "@/features/users/role-permissions";
import { ROLE_KEYS } from "@/lib/permissions";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { listRoles } from "@/server/services/users";

export const metadata: Metadata = { title: "Ролі та дозволи" };

const querySchema = z.object({ role: z.enum(ROLE_KEYS).catch("ADMIN") });

export default async function RolesPage({ searchParams }: PageProps<"/settings/roles">) {
  const ctx = await requirePage("users.manage");
  const query = querySchema.parse(await searchParams);
  const roles = await withTenant(ctx.tenantId, listRoles);
  const role = roles.find((item) => item.key === query.role)!;
  const editable = ctx.roleKey === "OWNER" && role.key !== "OWNER";
  return (
    <>
      <PageHeader title="Ролі та дозволи" back={{ href: "/settings", label: "Налаштування" }}>
        <LinkPills
          label="Роль"
          items={roles.map((item) => ({
            key: item.key,
            label: item.name,
            href: `/settings/roles?role=${item.key}`,
            count: item.members,
            active: item.key === role.key,
          }))}
        />
      </PageHeader>
      <p className="mb-4 max-w-prose px-1 text-sm text-pretty text-muted-foreground">{role.description}</p>
      {role.key === "OWNER" && (
        <Notice className="mb-5 lg:max-w-3xl">Власник завжди має всі дозволи, вимкнути їх не можна.</Notice>
      )}
      {!editable && role.key !== "OWNER" && (
        <Notice className="mb-5 lg:max-w-3xl">Дозволи ролей змінює лише власник організації.</Notice>
      )}
      <RolePermissions
        key={`${role.key}:${role.permissions.join()}`}
        id={role.id}
        initial={role.key === "OWNER" ? [...ctx.permissions] : role.permissions}
        editable={editable}
      />
    </>
  );
}
