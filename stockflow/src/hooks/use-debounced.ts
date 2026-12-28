"use client";

import { useEffect, useState } from "react";

/** Значення, яке змінюється лише після паузи у введенні: пошук не надсилає запит на кожну літеру. */
export function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
