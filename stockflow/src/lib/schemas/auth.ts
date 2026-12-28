import { z } from "zod";
import { passwordSchema } from "@/lib/passwords";
import { email, text } from "@/lib/schemas/common";

export const loginSchema = z.object({
  email,
  password: z.string({ error: "Введіть пароль" }).min(1, "Введіть пароль").max(200),
});

export const registerSchema = z.object({
  name: text(100, "Вкажіть ваше ім'я"),
  organizationName: text(120, "Вкажіть назву організації"),
  email,
  password: passwordSchema,
});

export const organizationSchema = z.object({ name: text(120, "Вкажіть назву організації") });

export const forgotPasswordSchema = z.object({ email });

export const resetPasswordSchema = z.object({
  token: z.string().min(10, "Посилання неправильне").max(200),
  password: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string({ error: "Введіть поточний пароль" }).min(1, "Введіть поточний пароль").max(200),
  newPassword: passwordSchema,
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(20).max(200),
  /** Лише для нового користувача: наявний приймає запрошення, увійшовши у свій обліковий запис. */
  name: text(100, "Вкажіть ваше ім'я").optional(),
  password: passwordSchema.optional(),
});
