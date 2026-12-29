"use client";

import type * as React from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { useIsDesktop } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

interface ResponsiveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  /** Кнопки внизу: завжди видимі, навіть коли вміст прокручується. */
  footer?: React.ReactNode;
  className?: string;
  /** Без відступів у вмісті: для списків від краю до краю. */
  flush?: boolean;
  /** Не закривати випадковим дотиком повз панель: у ній є незбережені дані. */
  persistent?: boolean;
}

/** Нижня панель на телефоні та вікно по центру на комп'ютері. */
export function ResponsiveDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  flush,
  persistent,
}: ResponsiveDialogProps) {
  const desktop = useIsDesktop();
  const body = (
    <div
      className={cn(
        "min-h-0 flex-1 scroll-pt-8 scroll-pb-4 overflow-y-auto overscroll-contain cramped:flex-none cramped:overflow-visible",
        flush ? "pb-2" : "px-5 py-4",
      )}
    >
      {children}
    </div>
  );

  if (desktop) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className={className}
          onInteractOutside={persistent ? (event) => event.preventDefault() : undefined}
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <div className="border-b py-4 pr-14 pl-5">
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription className="mt-0.5">{description}</DialogDescription>}
          </div>
          {body}
          {footer && <div className="flex justify-end gap-2 border-t px-5 py-3.5">{footer}</div>}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Drawer open={open} onOpenChange={onOpenChange} dismissible={!persistent} repositionInputs={false}>
      <DrawerContent
        className="mb-(--keyboard) max-h-[calc(92dvh-var(--keyboard))] cramped:scroll-pt-8 cramped:scroll-pb-3 cramped:overflow-y-auto cramped:overscroll-contain"
        onInteractOutside={persistent ? (event) => event.preventDefault() : undefined}
        {...(description ? {} : { "aria-describedby": undefined })}
      >
        <div className="px-5 pt-2 pb-3">
          <div className="flex items-start justify-between gap-3">
            <DrawerTitle className="min-w-0">{title}</DrawerTitle>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="-my-1.5 -mr-2 h-10 shrink-0 rounded-lg px-2 text-sm font-medium text-muted-foreground"
            >
              Закрити
            </button>
          </div>
          {description && <DrawerDescription className="mt-0.5">{description}</DrawerDescription>}
        </div>
        {body}
        {footer && (
          <div className="flex flex-wrap-reverse gap-2 border-t px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] *:flex-1 keyboard:pb-3">
            {footer}
          </div>
        )}
        {!footer && <div className="h-[env(safe-area-inset-bottom)] shrink-0" />}
      </DrawerContent>
    </Drawer>
  );
}
