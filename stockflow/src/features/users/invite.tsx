"use client";

import { UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useWatch } from "react-hook-form";
import type { POST } from "@/app/api/users/invitations/route";
import { CopyLink } from "@/components/copy-link";
import { Notice } from "@/components/feedback/notice";
import { ResponsiveDialog } from "@/components/feedback/responsive-dialog";
import { SelectField, TextField } from "@/components/form/fields";
import { FormDialog } from "@/components/form/form-dialog";
import { Button } from "@/components/ui/button";
import type { RoleOption } from "@/features/users/members";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { invitationSchema } from "@/lib/schemas/settings";

export function InviteButton({ roles }: { roles: RoleOption[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<{ email: string; url: string; sent: boolean } | null>(null);
  return (
    <>
      <Button onClick={() => setOpen(true)} className="max-lg:size-11 max-lg:px-0" aria-label="Запросити працівника">
        <UserPlus /> <span className="max-lg:hidden">Запросити</span>
      </Button>
      {open && (
        <InviteDialog
          roles={roles}
          onClose={() => setOpen(false)}
          onCreated={(invitation) => {
            setOpen(false);
            setCreated(invitation);
          }}
        />
      )}
      {created && (
        <ResponsiveDialog
          open
          onOpenChange={(next) => {
            if (next) return;
            setCreated(null);
            router.refresh();
          }}
          title={created.sent ? "Запрошення надіслано" : "Передайте це посилання"}
        >
          <div className="grid gap-4">
            {created.sent ? (
              <p className="text-sm text-pretty">
                Лист надійшов на {created.email}. Якщо його довго немає, передайте посилання самі.
              </p>
            ) : (
              <Notice kind="warning">
                Лист не надіслано: пошту ще не підключено або вона не відповіла. Надішліть посилання на {created.email}{" "}
                у зручному месенджері.
              </Notice>
            )}
            <CopyLink url={created.url} label="Посилання-запрошення" title="Запрошення до StockFlow" />
            <p className="text-xs text-pretty text-muted-foreground">
              Діє 7 днів і лише для цієї адреси. Не публікуйте його: за ним створюється обліковий запис. Після закриття
              вікна показати посилання вдруге не можна.
            </p>
          </div>
        </ResponsiveDialog>
      )}
    </>
  );
}

function InviteDialog({
  roles,
  onClose,
  onCreated,
}: {
  roles: RoleOption[];
  onClose: () => void;
  onCreated: (invitation: { email: string; url: string; sent: boolean }) => void;
}) {
  const form = useSchemaForm(invitationSchema, { email: "", roleId: roles.at(-1)?.id ?? "" });
  const roleId = useWatch({ control: form.control, name: "roleId" });
  const action = useAction<typeof POST>("POST", "/api/users/invitations", {
    // Посилання показують один раз, а з новою версією StockFlow оновлення перезавантажило б сторінку. Тому список
    // користувачів оновиться, коли посилання закриють.
    refresh: false,
    onSuccess: ({ url, sent }) => onCreated({ email: form.getValues("email").trim(), url, sent }),
    onProblem: (error) => applyFieldErrors(form, error),
  });
  return (
    <FormDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title="Запросити працівника"
      form={form}
      action={action}
      submitLabel="Запросити"
      onSubmit={(values) => void action.run(values)}
    >
      <TextField
        form={form}
        name="email"
        label="Email"
        type="email"
        inputMode="email"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
      />
      <SelectField form={form} name="roleId" label="Роль" hint={roles.find((role) => role.id === roleId)?.description}>
        {roles.map((role) => (
          <option key={role.id} value={role.id}>
            {role.name}
          </option>
        ))}
      </SelectField>
    </FormDialog>
  );
}
