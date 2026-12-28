"use client";

import { createContext, use } from "react";
import type { Currency } from "@/lib/domain/currency";
import type { PermissionKey, RoleKey } from "@/lib/permissions";

/** Хто працює і що йому дозволено. Лише для вигляду інтерфейсу: доступ завжди перевіряє сервер. */
export interface SessionInfo {
  userId: string;
  userName: string;
  userEmail: string;
  tenantId: string;
  organizationName: string;
  roleKey: RoleKey;
  roleName: string;
  permissions: PermissionKey[];
  currency: Currency;
  timezone: string;
  organizations: { id: string; name: string; role: string }[];
}

const SessionContext = createContext<SessionInfo | null>(null);

export const SessionProvider = ({ value, children }: { value: SessionInfo; children: React.ReactNode }) => (
  <SessionContext value={value}>{children}</SessionContext>
);

export function useSession(): SessionInfo & { can: (key: PermissionKey) => boolean } {
  const session = use(SessionContext);
  if (!session) throw new Error("useSession працює лише всередині застосунку після входу");
  return { ...session, can: (key) => session.permissions.includes(key) };
}
