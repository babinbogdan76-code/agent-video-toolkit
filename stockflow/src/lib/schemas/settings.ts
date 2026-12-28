import { z } from "zod";
import { PERMISSION_KEYS, type PermissionKey, ROLE_KEYS } from "@/lib/permissions";
import { email, id, optionalDecimal, text } from "@/lib/schemas/common";

const timezones = new Set(Intl.supportedValuesOf("timeZone").concat("Europe/Kyiv", "UTC"));

export const organizationSettingsSchema = z.object({
  name: text(120, "Вкажіть назву організації"),
  timezone: z.string().refine((value) => timezones.has(value), "Оберіть часовий пояс зі списку"),
  allowNegativeStock: z.boolean(),
});

export const ratesSchema = z.object({
  USD: optionalDecimal({ scale: 8, positive: true, max: 1_000_000 }),
  EUR: optionalDecimal({ scale: 8, positive: true, max: 1_000_000 }),
  CNY: optionalDecimal({ scale: 8, positive: true, max: 1_000_000 }),
});

export const notificationSettingsSchema = z.object({
  notifyLowStock: z.boolean(),
  notifyOutOfStock: z.boolean(),
  notifySlowMoving: z.boolean(),
  notifyPurchases: z.boolean(),
  notifyInventory: z.boolean(),
  notifyFailures: z.boolean(),
  notifySystem: z.boolean(),
  reminderFrequency: z.enum(["ONCE", "DAILY", "WEEKLY"]),
  slowMovingDays: z.coerce
    .number({ error: "Вкажіть кількість днів" })
    .int()
    .min(1, "Щонайменше 1 день")
    .max(3650, "Не більше 3650 днів"),
});
export type NotificationSettingsInput = z.output<typeof notificationSettingsSchema>;

/** Зміна методу собівартості: власник має ввести слово підтвердження. */
export const costingMethodSchema = z.object({
  method: z.enum(["WEIGHTED_AVERAGE", "FIFO"]),
  confirmation: z
    .string()
    .trim()
    .refine((value) => value.toUpperCase() === "ЗМІНИТИ", "Введіть слово ЗМІНИТИ"),
});

export const invitationSchema = z.object({ email, roleId: id("Оберіть роль") });

export const memberSchema = z.object({
  roleId: id("Оберіть роль"),
  status: z.enum(["ACTIVE", "DISABLED"]),
  categoryScope: z.array(z.uuid()).max(500).default([]),
});

export const rolePermissionsSchema = z.object({
  permissions: z.array(z.enum(PERMISSION_KEYS as [PermissionKey, ...PermissionKey[]])).max(PERMISSION_KEYS.length),
});

export const roleKeySchema = z.enum(ROLE_KEYS);

export const profileSchema = z.object({ name: text(100, "Вкажіть ваше ім'я") });
