"use client";

import { useState } from "react";
import type { POST as ActivateRoute } from "@/app/api/organizations/active/route";
import type { POST as LogoutRoute } from "@/app/api/auth/logout/route";
import { showProblem } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { clearDeviceData } from "@/lib/device";

/** Вихід і зміна організації перезавантажують сторінку повністю: у пам'яті не лишається чужих даних. */
export function useSessionActions() {
  const [pending, setPending] = useState(false);
  const perform = async (work: () => Promise<unknown>, target: string): Promise<void> => {
    setPending(true);
    try {
      await work();
      window.location.assign(target);
    } catch (error) {
      setPending(false);
      showProblem(error);
    }
  };
  return {
    pending,
    signOut: () =>
      perform(async () => {
        await api<typeof LogoutRoute>("POST", "/api/auth/logout");
        clearDeviceData();
      }, "/login"),
    activate: (id: string) =>
      perform(() => api<typeof ActivateRoute>("POST", "/api/organizations/active", { body: { id } }), "/"),
  };
}
