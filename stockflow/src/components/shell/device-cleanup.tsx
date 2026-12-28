"use client";

import { useEffect } from "react";
import { useSession } from "@/components/session";
import { dropStaleDrafts } from "@/lib/draft";

/** Прибирає з пристрою прострочені форми та форми того, хто користувався ним раніше. */
export function DeviceCleanup() {
  const { userId } = useSession();
  useEffect(() => dropStaleDrafts(userId), [userId]);
  return null;
}
