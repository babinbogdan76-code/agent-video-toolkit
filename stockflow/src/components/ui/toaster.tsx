"use client";

import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type * as React from "react";
import { Toaster as Sonner } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { useTheme } from "@/hooks/use-theme";

/** Дотик до сповіщення не закриває вікно під ним: наприклад, кнопка «Увійти» поверх відкритого чека. */
export function keepOpenForToast(event: Event): void {
  if (event.target instanceof Element && event.target.closest("[data-sonner-toaster]")) event.preventDefault();
}

/**
 * Шари: сторінка до 40, вікна 50, сканер 70, сповіщення 80, меню та спливні панелі 90.
 * Меню вище за сповіщення, бо часто саме в ньому лежить дія, яку сповіщення радить.
 */
export function Toaster() {
  const { dark } = useTheme();
  return (
    <Sonner
      theme={dark ? "dark" : "light"}
      position="top-center"
      containerAriaLabel="Повідомлення"
      closeButton
      duration={4000}
      mobileOffset={{ top: "var(--toast-top)" }}
      icons={{
        success: <CircleCheck className="size-5 text-success" />,
        info: <Info className="size-5 text-info" />,
        warning: <TriangleAlert className="size-5 text-warning" />,
        error: <CircleAlert className="size-5 text-destructive" />,
        loading: <Spinner />,
      }}
      toastOptions={{
        closeButtonAriaLabel: "Закрити",
        classNames: {
          toast: "pointer-events-auto",
          title: "text-sm font-medium",
          description: "text-xs text-muted-foreground",
        },
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "1rem",
          fontFamily: "inherit",
          zIndex: 80,
        } as React.CSSProperties
      }
    />
  );
}
