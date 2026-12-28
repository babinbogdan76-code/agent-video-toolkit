"use client";

import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type * as React from "react";
import { Toaster as Sonner } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { useTheme } from "@/hooks/use-theme";

export function Toaster() {
  const { dark } = useTheme();
  return (
    <Sonner
      theme={dark ? "dark" : "light"}
      position="top-center"
      containerAriaLabel="Повідомлення"
      closeButton
      duration={5000}
      mobileOffset={{ top: "calc(env(safe-area-inset-top) + 0.75rem)" }}
      icons={{
        success: <CircleCheck className="size-5 text-success" />,
        info: <Info className="size-5 text-info" />,
        warning: <TriangleAlert className="size-5 text-warning" />,
        error: <CircleAlert className="size-5 text-destructive" />,
        loading: <Spinner />,
      }}
      toastOptions={{ closeButtonAriaLabel: "Закрити", classNames: { title: "text-sm font-medium", description: "text-xs text-muted-foreground" } }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "1rem",
          fontFamily: "inherit",
        } as React.CSSProperties
      }
    />
  );
}
