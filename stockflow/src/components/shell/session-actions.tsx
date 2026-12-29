"use client";

import { useState } from "react";
import type { POST as ActivateRoute } from "@/app/api/organizations/active/route";
import type { POST as LogoutRoute } from "@/app/api/auth/logout/route";
import { ConfirmDialog } from "@/components/feedback/confirm";
import { useSession } from "@/components/session";
import { unsavedProducts } from "@/features/inventory/count-queue";
import { showProblem } from "@/hooks/use-action";
import { api } from "@/lib/api";
import { clearDeviceData } from "@/lib/device";
import { PRODUCTS_FORMS, formatCount } from "@/lib/format";

/** Вихід і зміна організації перезавантажують сторінку повністю: у пам'яті не лишається чужих даних. */
export function useSessionActions() {
  const { userId } = useSession();
  const [pending, setPending] = useState(false);
  const [asking, setAsking] = useState(false);
  const [unsaved, setUnsaved] = useState(0);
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
  const leave = () =>
    perform(async () => {
      await api<typeof LogoutRoute>("POST", "/api/auth/logout");
      clearDeviceData();
    }, "/login");
  return {
    pending,
    /** Вихід стирає з пристрою все. Якщо серед цього є пораховане, якого сервер ще не має, спершу питаємо. */
    signOut: () => {
      const found = unsavedProducts(userId);
      setUnsaved(found);
      if (found > 0) setAsking(true);
      else void leave();
    },
    activate: (id: string) =>
      perform(() => api<typeof ActivateRoute>("POST", "/api/organizations/active", { body: { id } }), "/"),
    /** Його треба показати поруч із кнопкою виходу. */
    dialog: (
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Вийти без запису підрахунку?"
        description={`В інвентаризації не записано ${formatCount(unsaved, PRODUCTS_FORMS)}. Після виходу ці числа зникнуть. Щоб зберегти їх, відкрийте інвентаризацію й натисніть «Записати».`}
        confirmLabel="Вийти"
        destructive
        pending={pending}
        onConfirm={() => void leave()}
      />
    ),
  };
}
