import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Головна дія сторінки завжди під великим пальцем: панель стоїть над нижнім меню, а коли відкрито клавіатуру,
 * піднімається над нею (висоту стежить KeyboardInset).
 */
export function SubmitBar({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="submit-bar"
      className={cn(
        "sticky bottom-[calc(var(--nav)+env(safe-area-inset-bottom))] z-20 -mx-4 mt-5 border-t bg-background/95 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:bottom-0 lg:mx-0 lg:px-0 keyboard:bottom-(--keyboard)",
        className,
      )}
      {...props}
    >
      <div className="flex flex-wrap-reverse items-center gap-2 *:data-[slot=button]:flex-1 lg:justify-end lg:*:data-[slot=button]:flex-none">
        {children}
      </div>
    </div>
  );
}
