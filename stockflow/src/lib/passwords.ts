import { z } from "zod";

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

/** Найпоширеніші паролі достатньої довжини. Їх пробують першими під час підбору. */
const COMMON = new Set([
  "1234567890",
  "0123456789",
  "12345678910",
  "0987654321",
  "1111111111",
  "0000000000",
  "1q2w3e4r5t",
  "1qaz2wsx3edc",
  "qwertyuiop",
  "qwerty1234",
  "qwerty12345",
  "qwerty123456",
  "password12",
  "password123",
  "password1234",
  "passw0rd123",
  "iloveyou123",
  "administrator",
  "admin12345",
  "admin123456",
  "stockflow123",
  "ukraine2024",
  "ukraine2025",
  "ukraine2026",
  "йцукенгшщз",
  "пароль1234",
  "пароль12345",
]);

export const passwordSchema = z
  .string({ error: "Введіть пароль" })
  .min(PASSWORD_MIN, `Пароль має містити щонайменше ${PASSWORD_MIN} символів`)
  .max(PASSWORD_MAX, `Пароль має містити щонайбільше ${PASSWORD_MAX} символів`)
  .refine((value) => !COMMON.has(value.toLowerCase()), "Цей пароль надто поширений, оберіть інший")
  .refine((value) => new Set(value).size >= 4, "Пароль складається з майже однакових символів, оберіть інший");
