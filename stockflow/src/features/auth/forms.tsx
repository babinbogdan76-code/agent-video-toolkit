"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { POST as ForgotRoute } from "@/app/api/auth/forgot-password/route";
import type { POST as LoginRoute } from "@/app/api/auth/login/route";
import type { POST as LogoutRoute } from "@/app/api/auth/logout/route";
import type { POST as RegisterRoute } from "@/app/api/auth/register/route";
import type { POST as ResetRoute } from "@/app/api/auth/reset-password/route";
import type { POST as AcceptRoute } from "@/app/api/invitations/accept/route";
import type { POST as OrganizationRoute } from "@/app/api/organizations/route";
import { Notice } from "@/components/feedback/notice";
import { PasswordField, TextField } from "@/components/form/fields";
import { Button } from "@/components/ui/button";
import { AuthForm } from "@/features/auth/auth-form";
import { useAction } from "@/hooks/use-action";
import { useSchemaForm } from "@/hooks/use-schema-form";
import {
  acceptInvitationSchema,
  forgotPasswordSchema,
  loginSchema,
  organizationSchema,
  registerSchema,
  resetPasswordSchema,
} from "@/lib/schemas/auth";

/** Повне перезавантаження: застосунок стартує вже з новим сеансом. Обіцянка не виконується: форма зайнята до кінця. */
const enter = (path = "/"): Promise<void> => {
  window.location.assign(path);
  return new Promise(() => undefined);
};
const PASSWORD_HINT = "Щонайменше 10 символів. Найпростіше взяти кілька слів, які легко запам'ятати.";
const emailInput = {
  type: "email",
  inputMode: "email",
  autoCapitalize: "none",
  autoCorrect: "off",
  spellCheck: false,
} as const;

export function LoginForm({ next, email = "" }: { next: string; email?: string }) {
  const form = useSchemaForm(loginSchema, { email, password: "" });
  return (
    <AuthForm<typeof loginSchema, typeof LoginRoute>
      form={form}
      url="/api/auth/login"
      submitLabel="Увійти"
      onSuccess={() => enter(next)}
    >
      <TextField form={form} name="email" label="Email" autoComplete="username" autoFocus={!email} {...emailInput} />
      <PasswordField
        form={form}
        name="password"
        label="Пароль"
        autoComplete="current-password"
        autoFocus={Boolean(email)}
      />
    </AuthForm>
  );
}

export function RegisterForm() {
  const form = useSchemaForm(registerSchema, { name: "", organizationName: "", email: "", password: "" });
  return (
    <AuthForm<typeof registerSchema, typeof RegisterRoute>
      form={form}
      url="/api/auth/register"
      submitLabel="Створити облік"
      onSuccess={() => enter()}
    >
      <TextField form={form} name="name" label="Ваше ім'я" autoComplete="name" autoFocus />
      <TextField form={form} name="organizationName" label="Назва бізнесу або магазину" autoComplete="organization" />
      <TextField form={form} name="email" label="Email" autoComplete="username" {...emailInput} />
      <PasswordField form={form} name="password" label="Пароль" autoComplete="new-password" hint={PASSWORD_HINT} />
    </AuthForm>
  );
}

export function ForgotPasswordForm() {
  const form = useSchemaForm(forgotPasswordSchema, { email: "" });
  const [sentTo, setSentTo] = useState<string | null>(null);
  if (sentTo) {
    return (
      <Notice kind="success" title="Перевірте пошту">
        Якщо для {sentTo} є обліковий запис, ми надіслали лист із посиланням. Воно діє одну годину. Не бачите листа?
        Подивіться у спамі.
      </Notice>
    );
  }
  return (
    <AuthForm<typeof forgotPasswordSchema, typeof ForgotRoute>
      form={form}
      url="/api/auth/forgot-password"
      submitLabel="Надіслати посилання"
      onSuccess={() => setSentTo(form.getValues("email"))}
    >
      <TextField form={form} name="email" label="Email" autoComplete="username" autoFocus {...emailInput} />
    </AuthForm>
  );
}

const newPasswordSchema = resetPasswordSchema.pick({ password: true });

export function ResetPasswordForm({ token }: { token: string }) {
  const form = useSchemaForm(newPasswordSchema, { password: "" });
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <Notice kind="success" title="Пароль змінено" actions={<Button onClick={() => enter("/login")}>Увійти</Button>}>
        На всіх пристроях виконано вихід. Увійдіть із новим паролем.
      </Notice>
    );
  }
  return (
    <AuthForm<typeof newPasswordSchema, typeof ResetRoute>
      form={form}
      url="/api/auth/reset-password"
      submitLabel="Зберегти пароль"
      body={(values) => ({ token, password: values.password })}
      onSuccess={() => setDone(true)}
    >
      <PasswordField
        form={form}
        name="password"
        label="Новий пароль"
        autoComplete="new-password"
        autoFocus
        hint={PASSWORD_HINT}
      />
    </AuthForm>
  );
}

const newMemberSchema = acceptInvitationSchema.pick({ name: true, password: true }).required();

export function AcceptAsNewUser({ token, email }: { token: string; email: string }) {
  const form = useSchemaForm(newMemberSchema, { name: "", password: "" });
  return (
    <AuthForm<typeof newMemberSchema, typeof AcceptRoute>
      form={form}
      url="/api/invitations/accept"
      submitLabel="Приєднатися"
      body={(values) => ({ token, ...values })}
      onSuccess={() => enter()}
    >
      {/* Поле лише для менеджера паролів: він збереже пароль разом з адресою. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <TextField form={form} name="name" label="Ваше ім'я" autoComplete="name" autoFocus />
      <PasswordField form={form} name="password" label="Пароль" autoComplete="new-password" hint={PASSWORD_HINT} />
    </AuthForm>
  );
}

export function AcceptInvitationButton({ token }: { token: string }) {
  const accept = useAction<typeof AcceptRoute>("POST", "/api/invitations/accept", {
    onSuccess: () => enter(),
    refresh: false,
  });
  return (
    <Button size="lg" className="w-full" pending={accept.pending} onClick={() => void accept.run({ token })}>
      Приєднатися
    </Button>
  );
}

export function OrganizationForm() {
  const form = useSchemaForm(organizationSchema, { name: "" });
  return (
    <AuthForm<typeof organizationSchema, typeof OrganizationRoute>
      form={form}
      url="/api/organizations"
      submitLabel="Створити організацію"
      onSuccess={() => enter()}
    >
      <TextField form={form} name="name" label="Назва бізнесу або магазину" autoComplete="organization" autoFocus />
    </AuthForm>
  );
}

export function SignOutButton({ target = "/login", label = "Вийти" }: { target?: string; label?: string }) {
  const router = useRouter();
  const logout = useAction<typeof LogoutRoute>("POST", "/api/auth/logout", { leave: () => router.push(target) });
  return (
    <Button variant="secondary" size="lg" className="w-full" pending={logout.pending} onClick={() => void logout.run()}>
      {label}
    </Button>
  );
}
