"use client";

import type * as React from "react";

interface GuardedFormProps extends Omit<React.ComponentProps<"form">, "onSubmit"> {
  onSubmit: () => void;
}

/**
 * Форма, яка змінює склад або гроші. Проводить операцію лише кнопка: Enter у полі нічого не надсилає,
 * бо саме цією клавішею сканер штрихкодів закінчує кожен код.
 */
export function GuardedForm({ onSubmit, children, ...props }: GuardedFormProps) {
  return (
    <form
      noValidate
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      {...props}
    >
      {children}
    </form>
  );
}
