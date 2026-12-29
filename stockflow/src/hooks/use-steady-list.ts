"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

/** За цей час людина не встигає ні помітити, що рядки помінялися місцями, ні спинити палець. */
const SETTLE_MS = 300;
/** Клік приходить уже після відпускання, на телефоні окремою подією. Доти список ще стоїть. */
const CLICK_MS = 400;

interface SteadyList<T> {
  items: readonly T[];
  /** Панель зі списком: щойно оновлена, вона не коротшає одразу, щоб дотик не влучив у те, що під нею. */
  panel: RefObject<HTMLDivElement | null>;
  /** Список щойно оновився. */
  settling: boolean;
  /** Рядок щойно став на місце іншого, тож дотик сюди призначався не йому. */
  moved: (index: number) => boolean;
  /** Рядок натиснуто: відтепер і до кліку список не міняється. */
  press: (index: number) => void;
  /** Клік по рядку: чи справді людина вибирала саме його. */
  release: () => boolean;
}

/**
 * Підказки, які оновлюються, поки палець уже летить до рядка. Без захисту дотик губиться між старим і новим
 * списком або вибирає сусідній товар, і в чеку опиняється не те. Тому під натисканням список завмирає, а рядок, який
 * щойно став на чуже місце, ще мить не вибирається: краще торкнутися вдруге, ніж продати інший товар.
 */
export function useSteadyList<T extends { id: string }>(latest: readonly T[]): SteadyList<T> {
  const [items, setItems] = useState(latest);
  const [replaced, setReplaced] = useState<readonly T[]>([]);
  const [pressed, setPressed] = useState(false);
  const meant = useRef(true);
  const panel = useRef<HTMLDivElement>(null);
  const height = useRef(0);

  if (items !== latest && !pressed) {
    setItems(latest);
    setReplaced(items);
  }
  const settling = replaced.length > 0;
  const moved = (index: number): boolean => index < replaced.length && replaced[index]!.id !== items[index]?.id;

  useEffect(() => {
    if (replaced.length === 0) return;
    const timer = setTimeout(() => setReplaced([]), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [replaced]);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    if (!settling) {
      height.current = element.offsetHeight;
      return;
    }
    element.style.minHeight = `${height.current}px`;
    return () => {
      element.style.minHeight = "";
    };
  });

  useEffect(() => {
    if (!pressed) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const free = (): void => setPressed(false);
    const again = (): void => clearTimeout(timer);
    const lift = (): void => {
      timer = setTimeout(free, CLICK_MS);
    };
    window.addEventListener("pointerdown", again);
    window.addEventListener("pointerup", lift);
    window.addEventListener("pointercancel", free);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", again);
      window.removeEventListener("pointerup", lift);
      window.removeEventListener("pointercancel", free);
    };
  }, [pressed]);

  return {
    items,
    panel,
    settling,
    moved,
    press: (index) => {
      meant.current = !moved(index);
      setPressed(true);
    },
    release: () => {
      const chosen = meant.current;
      meant.current = true;
      setPressed(false);
      return chosen;
    },
  };
}
