"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { useSession } from "@/components/session";
import { changed, createDraftStore, draftKey } from "@/lib/draft";

export interface Draft<T extends object> {
  /** Коли заповнювали форму, яку щойно відновлено. null: форма нова. */
  restoredAt: Date | null;
  save: (value: T | null) => void;
  startOver: () => void;
  close: () => void;
}

/**
 * Зберігає незавершену форму на пристрої та повертає її після перезавантаження сторінки.
 * `editing`: форма змінює наявний запис. Якщо його тим часом змінив хтось інший, чернетка вже не діє.
 */
export function useDraft<T extends object>(
  name: string,
  initial: T,
  apply: (value: T, restoring: boolean) => void,
  editing = false,
): Draft<T> {
  const { tenantId, userId } = useSession();
  const [store] = useState(() => createDraftStore(draftKey(userId, tenantId, name), initial, editing));
  const restored = useSyncExternalStore(store.subscribe, store.restored, () => null);
  const latest = useRef(apply);
  useEffect(() => {
    latest.current = apply;
  });
  useEffect(() => {
    if (restored) latest.current(restored.value, true);
  }, [restored]);

  const startOver = useCallback(() => {
    const before = store.startOver();
    latest.current(store.initial, false);
    if (before)
      toast("Форму очищено", {
        duration: 10_000,
        action: { label: "Повернути", onClick: () => latest.current(before, false) },
      });
  }, [store]);

  return { restoredAt: restored && new Date(restored.savedAt), save: store.save, startOver, close: store.close };
}

/** Те саме для форм React Hook Form. */
export function useFormDraft<V extends FieldValues, T>(
  form: UseFormReturn<V, unknown, T>,
  name: string,
  initial: V,
  editing = false,
): Draft<V> {
  const { getValues, reset, subscribe } = form;
  const draft = useDraft<V>(
    name,
    initial,
    // Введене, поки сторінка завантажувалася, новіше за чернетку.
    (value, restoring) =>
      reset(restoring ? { ...value, ...changed(getValues(), initial) } : value, { keepDefaultValues: true }),
    editing,
  );
  const { save } = draft;
  useEffect(
    () => subscribe({ formState: { values: true }, callback: ({ values }) => save(values) }),
    [subscribe, save],
  );
  return draft;
}
