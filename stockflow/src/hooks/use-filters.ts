"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";

export type FilterValues = Record<string, string | null | undefined>;

/** Фільтри живуть в адресі сторінки: їх можна оновити, надіслати посиланням і повернути кнопкою «Назад». */
export function useFilters(): { values: URLSearchParams; apply: (changes: FilterValues) => void; pending: boolean } {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const apply = useCallback(
    (changes: FilterValues) => {
      const next = new URLSearchParams(params);
      next.delete("page");
      next.delete("before");
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      const query = next.toString();
      startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
    },
    [params, pathname, router],
  );
  return { values: params, apply, pending };
}
