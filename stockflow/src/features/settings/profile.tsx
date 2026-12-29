"use client";

import { Laptop, LogOut, Smartphone } from "lucide-react";
import type { POST as ChangePasswordRoute } from "@/app/api/auth/change-password/route";
import type { DELETE as RevokeRoute } from "@/app/api/auth/sessions/[sessionId]/route";
import type { DELETE as RevokeOthersRoute } from "@/app/api/auth/sessions/route";
import type { PUT } from "@/app/api/profile/route";
import { ConfirmAction } from "@/components/feedback/confirm";
import { PasswordField, TextField } from "@/components/form/fields";
import { Section } from "@/components/layout/page";
import { useSessionActions } from "@/components/shell/session-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { applyFieldErrors, useSchemaForm } from "@/hooks/use-schema-form";
import { formatDateTime } from "@/lib/format";
import { PASSWORD_MIN } from "@/lib/passwords";
import { changePasswordSchema } from "@/lib/schemas/auth";
import { profileSchema } from "@/lib/schemas/settings";
import type { SessionItem } from "@/server/auth/sessions";

export function ProfileName({ name, email }: { name: string; email: string }) {
  const form = useSchemaForm(profileSchema, { name });
  const action = useAction<typeof PUT>("PUT", "/api/profile", {
    success: "Ім'я змінено",
    onSuccess: () => form.reset(form.getValues()),
    onProblem: (error) => applyFieldErrors(form, error),
  });
  return (
    <Section title="Хто ви">
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(event) => void form.handleSubmit((values) => void action.run(values))(event)}
      >
        <TextField form={form} name="name" label="Ім'я" hint="Його видно в чеках і журналах." autoComplete="name" />
        <p className="text-sm">
          <span className="text-muted-foreground">Email для входу:</span> <span className="break-words">{email}</span>
        </p>
        <Button
          type="submit"
          variant="outline"
          className="justify-self-start"
          pending={action.pending}
          disabled={!form.formState.isDirty}
        >
          Зберегти
        </Button>
      </form>
    </Section>
  );
}

export function ChangePassword({ email }: { email: string }) {
  const form = useSchemaForm(changePasswordSchema, { currentPassword: "", newPassword: "" });
  const action = useAction<typeof ChangePasswordRoute>("POST", "/api/auth/change-password", {
    success: "Пароль змінено, інші сеанси завершено",
    onSuccess: () => form.reset(),
    onProblem: (error) => applyFieldErrors(form, error),
  });
  return (
    <Section title="Пароль">
      <form
        method="post"
        noValidate
        className="grid gap-4"
        onSubmit={(event) => void form.handleSubmit((values) => void action.run(values))(event)}
      >
        {/* Менеджер паролів розуміє, для якого облікового запису зберегти новий пароль. */}
        <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
        <PasswordField form={form} name="currentPassword" label="Поточний пароль" autoComplete="current-password" />
        <PasswordField
          form={form}
          name="newPassword"
          label="Новий пароль"
          autoComplete="new-password"
          hint={`Щонайменше ${PASSWORD_MIN} символів. На інших пристроях доведеться увійти знову.`}
        />
        <Button type="submit" variant="outline" className="justify-self-start" pending={action.pending}>
          Змінити пароль
        </Button>
      </form>
    </Section>
  );
}

export function Sessions({ sessions, timezone }: { sessions: SessionItem[]; timezone: string }) {
  const { signOut, pending, dialog } = useSessionActions();
  const revoke = useAction<typeof RevokeRoute>("DELETE", "/api/auth/sessions", { success: "Сеанс завершено" });
  return (
    <Section
      title="Де ви увійшли"
      flush
      actions={
        sessions.length > 1 && (
          <ConfirmAction<typeof RevokeOthersRoute>
            method="DELETE"
            url="/api/auth/sessions"
            title="Вийти на всіх інших пристроях?"
            description="Цей пристрій залишиться в системі, на решті доведеться ввести пароль."
            confirmLabel="Вийти"
            destructive
            success={(result) => `Завершено сеансів: ${result.count}`}
            trigger={
              <Button variant="ghost" size="sm">
                Вийти на інших
              </Button>
            }
          />
        )
      }
    >
      <ul className="divide-y">
        {sessions.map((session) => {
          const Icon = /iPhone|Android|iPad/.test(session.device) ? Smartphone : Laptop;
          return (
            <li key={session.id} className="flex min-h-14 items-center gap-3 py-2.5 pr-3 pl-4">
              <Icon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{session.device}</p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {session.current ? "Активний зараз" : `Остання дія: ${formatDateTime(session.updatedAt, timezone)}`}
                  {session.ipAddress && `, ${session.ipAddress}`}
                </p>
              </div>
              {session.current ? (
                <Badge variant="success">Цей пристрій</Badge>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={revoke.pending}
                  onClick={() => void revoke.run(undefined, `/api/auth/sessions/${session.id}`)}
                >
                  Завершити
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="border-t p-3">
        <Button variant="ghost" pending={pending} onClick={signOut}>
          <LogOut /> Вийти на цьому пристрої
        </Button>
        {dialog}
      </div>
    </Section>
  );
}
