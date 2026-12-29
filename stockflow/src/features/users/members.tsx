"use client";

import { Ellipsis, KeyRound, Trash2, UserCog } from "lucide-react";
import { useState } from "react";
import { useWatch } from "react-hook-form";
import type { DELETE as RevokeRoute } from "@/app/api/users/invitations/[id]/route";
import type { POST as ResetRoute } from "@/app/api/users/[id]/reset-link/route";
import type { PUT } from "@/app/api/users/[id]/route";
import { CopyLink } from "@/components/copy-link";
import { ConfirmAction } from "@/components/feedback/confirm";
import { ResponsiveDialog } from "@/components/feedback/responsive-dialog";
import { SelectField, SwitchRow } from "@/components/form/fields";
import { FormDialog } from "@/components/form/form-dialog";
import { Section } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { formatDate } from "@/lib/format";
import { memberSchema } from "@/lib/schemas/settings";
import type { InvitationItem, MemberItem } from "@/server/services/users";

export interface RoleOption {
  id: string;
  name: string;
  description: string;
}
interface CategoryOption {
  id: string;
  name: string;
  parentId: string | null;
}

interface MembersProps {
  members: (MemberItem & { manageable: boolean })[];
  invitations: InvitationItem[];
  roles: RoleOption[];
  categories: CategoryOption[];
  userId: string;
  timezone: string;
}

export function Members({ members, invitations, roles, categories, userId, timezone }: MembersProps) {
  const [dialog, setDialog] = useState<
    { kind: "edit" | "reset"; member: MemberItem } | { kind: "revoke"; invitation: InvitationItem } | null
  >(null);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const close = (): void => setDialog(null);
  const scopeOf = (member: MemberItem): string | null => {
    if (member.categoryScope.length === 0) return null;
    const names = member.categoryScope
      .map((id) => categories.find((category) => category.id === id)?.name)
      .filter(Boolean);
    return names.length > 0
      ? `Лише категорії: ${names.join(", ")}`
      : "Дозволені категорії видалено, тому товарів не видно";
  };

  return (
    <div className="grid gap-5 lg:max-w-3xl">
      <Section flush>
        <ul className="divide-y">
          {members.map((member) => (
            <li key={member.id} className="flex min-h-16 items-center gap-3 py-2.5 pr-2 pl-4">
              <span
                aria-hidden
                className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-sm font-semibold"
              >
                {member.user.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium break-words">
                  {member.user.name}{" "}
                  {member.user.id === userId && <span className="font-normal text-muted-foreground">(це ви)</span>}
                </p>
                <p className="text-xs break-words text-muted-foreground">{member.user.email}</p>
                <p className="mt-0.5 text-xs text-pretty text-muted-foreground">
                  {[member.role.name, scopeOf(member)].filter(Boolean).join(". ")}
                </p>
              </div>
              {member.status === "DISABLED" && <Badge variant="danger">Вимкнено</Badge>}
              {member.manageable && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`Дії з користувачем ${member.user.name}`}>
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setDialog({ kind: "edit", member })}>
                      <UserCog /> Змінити доступ
                    </DropdownMenuItem>
                    {member.status === "ACTIVE" && (
                      <DropdownMenuItem onSelect={() => setDialog({ kind: "reset", member })}>
                        <KeyRound /> Відновити пароль
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          ))}
        </ul>
      </Section>

      {invitations.length > 0 && (
        <Section title="Запрошені" flush>
          <ul className="divide-y">
            {invitations.map((invitation) => (
              <li key={invitation.id} className="flex min-h-14 items-center gap-3 py-2 pr-2 pl-4">
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">{invitation.email}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {invitation.role.name}, посилання діє до {formatDate(invitation.expiresAt, timezone)}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Скасувати запрошення для ${invitation.email}`}
                  onClick={() => setDialog({ kind: "revoke", invitation })}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {dialog?.kind === "edit" && (
        <MemberDialog member={dialog.member} roles={roles} categories={categories} onClose={close} />
      )}
      {dialog?.kind === "reset" && (
        <ConfirmAction<typeof ResetRoute>
          open
          onOpenChange={(open) => !open && close()}
          method="POST"
          url={`/api/users/${dialog.member.id}/reset-link`}
          title={`Створити посилання для ${dialog.member.user.name}?`}
          description="За цим посиланням працівник задасть новий пароль. Теперішній пароль діятиме, доки не буде задано новий."
          confirmLabel="Створити"
          refresh={false}
          onSuccess={({ url }) => {
            setLink({ name: dialog.member.user.name, url });
            close();
          }}
        />
      )}
      {dialog?.kind === "revoke" && (
        <ConfirmAction<typeof RevokeRoute>
          open
          onOpenChange={(open) => !open && close()}
          method="DELETE"
          url={`/api/users/invitations/${dialog.invitation.id}`}
          title={`Скасувати запрошення для ${dialog.invitation.email}?`}
          description="Надіслане посилання перестане працювати."
          confirmLabel="Скасувати запрошення"
          cancelLabel="Лишити"
          destructive
          success="Запрошення скасовано"
          onSuccess={close}
        />
      )}
      {link && (
        <ResponsiveDialog open onOpenChange={(open) => !open && setLink(null)} title="Посилання для нового пароля">
          <div className="grid gap-4">
            <p className="text-sm text-pretty">
              Передайте його особисто: {link.name} відкриє посилання і введе новий пароль. Після цього всі відкриті
              сеанси завершаться.
            </p>
            <CopyLink url={link.url} label="Посилання для нового пароля" title="Новий пароль StockFlow" />
            <p className="text-xs text-muted-foreground">Діє одну годину і лише один раз.</p>
          </div>
        </ResponsiveDialog>
      )}
    </div>
  );
}

function MemberDialog({
  member,
  roles,
  categories,
  onClose,
}: {
  member: MemberItem;
  roles: RoleOption[];
  categories: CategoryOption[];
  onClose: () => void;
}) {
  const form = useSchemaForm(memberSchema, {
    roleId: member.role.id,
    status: member.status,
    categoryScope: member.categoryScope.filter((id) => categories.some((category) => category.id === id)),
  });
  const [limited, setLimited] = useState(member.categoryScope.length > 0);
  const [roleId, status, scope = []] = useWatch({ control: form.control, name: ["roleId", "status", "categoryScope"] });
  const action = useAction<typeof PUT>("PUT", `/api/users/${member.id}`, {
    success: "Доступ змінено",
    onSuccess: onClose,
    onProblem: (error) => applyFieldErrors(form, error),
  });
  const selected = new Set(scope);
  const toggle = (id: string, checked: boolean): void => {
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    form.setValue("categoryScope", [...next], { shouldDirty: true });
    form.clearErrors("categoryScope");
  };
  const error = form.formState.errors.categoryScope?.message;

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={member.user.name}
      description={member.user.email}
      form={form}
      action={action}
      submitLabel="Зберегти"
      onSubmit={(values) => {
        // Вимкнути працівника можна й тоді, коли з його категорій не лишилося жодної: обмеження лишається, яким було.
        const kept = values.status === "DISABLED" ? member.categoryScope : [];
        const categoryScope = values.categoryScope.length > 0 ? values.categoryScope : kept;
        if (limited && categoryScope.length === 0)
          form.setError("categoryScope", { message: "Оберіть хоча б одну категорію" });
        else void action.run({ ...values, categoryScope: limited ? categoryScope : [] });
      }}
    >
      <SwitchRow
        label="Доступ до обліку"
        hint="Вимкнений користувач одразу втрачає доступ. Його чеки та записи в журналах залишаються."
        checked={status === "ACTIVE"}
        onCheckedChange={(checked) => form.setValue("status", checked ? "ACTIVE" : "DISABLED", { shouldDirty: true })}
      />
      <SelectField form={form} name="roleId" label="Роль" hint={roles.find((role) => role.id === roleId)?.description}>
        {roles.map((role) => (
          <option key={role.id} value={role.id}>
            {role.name}
          </option>
        ))}
      </SelectField>
      <div>
        <SwitchRow
          label="Лише окремі категорії"
          hint="Користувач бачитиме і продаватиме тільки товари з них. Зведені суми, чужі чеки, закупівлі та фінанси будуть закриті."
          checked={limited}
          onCheckedChange={setLimited}
        />
        {limited &&
          (categories.length > 0 ? (
            <ul className="mt-1 max-h-72 divide-y overflow-y-auto rounded-xl border">
              {categories.map((category) => {
                const inherited = category.parentId !== null && selected.has(category.parentId);
                return (
                  <li key={category.id}>
                    <label className="flex min-h-11 items-center gap-3 px-3.5 py-2 text-sm">
                      <Checkbox
                        checked={inherited || selected.has(category.id)}
                        disabled={inherited}
                        onCheckedChange={(checked) => toggle(category.id, checked === true)}
                      />
                      <span className="min-w-0 break-words">{category.name}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">Спочатку створіть категорії в розділі «Товари».</p>
          ))}
        {error && (
          <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">
            {error}
          </p>
        )}
      </div>
    </FormDialog>
  );
}
