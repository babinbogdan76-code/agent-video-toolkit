"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

/**
 * Діалог створення, який можна відкрити посиланням (?add=1): так працюють швидкі дії на головній.
 * Після закриття параметр зникає з адреси, щоб оновлення сторінки не відкривало діалог знову.
 */
export function useAddParam(): [boolean, (open: boolean) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const requested = params.get("add") === "1";
  const [open, setOpen] = useState(requested);
  const [seen, setSeen] = useState(requested);
  if (requested !== seen) {
    setSeen(requested);
    if (requested) setOpen(true);
  }
  const change = (next: boolean): void => {
    setOpen(next);
    if (next || !requested) return;
    const rest = new URLSearchParams(params);
    rest.delete("add");
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  return [open, change];
}
