import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page";
import { InviteButton } from "@/features/users/invite";
import { Members } from "@/features/users/members";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { categoryOptions } from "@/server/services/categories";
import { listMembers, listRoles } from "@/server/services/users";

export const metadata: Metadata = { title: "Користувачі" };

export default async function UsersPage() {
  const ctx = await requirePage("users.manage");
  const { list, roles, categories } = await withTenant(ctx.tenantId, async (tx) => ({
    list: await listMembers(tx),
    roles: await listRoles(tx),
    categories: await categoryOptions(tx, ctx),
  }));
  // Роздати більше прав, ніж маєш сам, сервер не дозволить, тому такі ролі не пропонуємо.
  const grantable = roles.filter(
    (role) =>
      role.key !== "OWNER" && (ctx.roleKey === "OWNER" || role.permissions.every((key) => ctx.permissions.has(key))),
  );
  const allowed = new Set(grantable.map((role) => role.id));
  const options = grantable.map(({ id, name, description }) => ({ id, name, description }));
  return (
    <>
      <PageHeader
        title="Користувачі"
        back={{ href: "/settings", label: "Налаштування" }}
        actions={options.length > 0 && <InviteButton roles={options} />}
      />
      <Members
        members={list.members.map((member) => ({
          ...member,
          manageable: member.user.id !== ctx.userId && allowed.has(member.role.id),
        }))}
        invitations={list.invitations}
        roles={options}
        categories={categories}
        userId={ctx.userId}
        timezone={ctx.settings.timezone}
      />
    </>
  );
}
