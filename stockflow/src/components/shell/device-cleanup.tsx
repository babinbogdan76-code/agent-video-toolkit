"use client";

import { useEffect } from "react";
import { useSession } from "@/components/session";
import { dropStaleCounts } from "@/features/inventory/count-queue";
import { dropStaleDrafts } from "@/lib/draft";

/** Прибирає з пристрою прострочені форми й підрахунки та форми того, хто користувався ним раніше. */
export function DeviceCleanup() {
  const { userId } = useSession();
  useEffect(() => {
    dropStaleDrafts(userId);
    dropStaleCounts();
  }, [userId]);
  return null;
}
