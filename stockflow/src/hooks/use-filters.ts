"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";
import { showNoConnection } from "@/hooks/use-action";
import { isOnline } from "@/hooks/use-online";

export type FilterValues = Record<string, string | null | undefined>;

interface Filters {
  values: URLSearchParams;
  /** false: зв'язку немає, список лишається як був. */
  apply: (changes: FilterValues) => boolean;
  pending: boolean;
}

/** Фільтри живуть в адресі сторінки: їх можна оновити, надіслати посиланням і повернути кнопкою «Назад». */
export function useFilters(): Filters {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const apply = useCallback(
    (changes: FilterValues) => {
      if (!isOnline()) {
        showNoConnection();
        return false;
      }
      const next = new URLSearchParams(params);
      next.delete("page");
      next.delete("before");
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      const query = next.toString();
      startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
      return true;
    },
    [params, pathname, router],
  );
  return { values: params, apply, pending };
}
