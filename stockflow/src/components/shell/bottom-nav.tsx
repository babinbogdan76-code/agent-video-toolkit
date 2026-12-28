"use client";

import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "@/components/session";
import {
  HOME,
  type NavItem,
  PRODUCTS,
  RECEIPTS,
  SELL,
  STOCK,
  isActive,
  isAllowed,
} from "@/components/shell/navigation";
import { useUnread } from "@/components/shell/unread";
import { cn } from "@/lib/utils";

const MORE: NavItem = { href: "/more", label: "Ще", icon: Ellipsis };

/** Нижнє меню телефона. «Продаж» посередині, під великим пальцем, і єдиний жовтий. */
export function BottomNav() {
  const pathname = usePathname();
  const { permissions } = useSession();
  const { unread } = useUnread();
  const items = [HOME, PRODUCTS, SELL, isAllowed(STOCK, permissions) ? STOCK : RECEIPTS, MORE].filter((item) =>
    isAllowed(item, permissions),
  );
  const known = items.some((item) => item !== MORE && isActive(item.href, pathname));

  return (
    <nav
      aria-label="Головне меню"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/96 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden print:hidden keyboard:hidden"
    >
      <ul className="mx-auto grid h-(--nav) max-w-lg auto-cols-fr grid-flow-col">
        {items.map((item) => {
          const active = item === MORE ? !known : isActive(item.href, pathname);
          const Icon = item.icon;
          return (
            <li key={item.href} className="min-w-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex h-full flex-col items-center justify-end pb-1.5 text-2xs font-medium text-muted-foreground transition-colors focus-visible:-outline-offset-2",
                  active && "font-semibold text-foreground",
                )}
              >
                {item === SELL ? (
                  <span className="mb-1 grid h-[2.125rem] w-13 place-items-center rounded-xl bg-sale text-sale-foreground">
                    <Icon className="size-6" strokeWidth={2} />
                  </span>
                ) : (
                  <Icon className="mb-1.5 size-6" strokeWidth={active ? 2.25 : 1.75} />
                )}
                <span className={cn("truncate leading-4", item === SELL && "font-semibold text-foreground")}>
                  {item.label}
                </span>
                {item === MORE && unread > 0 && (
                  <span
                    aria-label="Є нові сповіщення"
                    className="absolute top-2 left-[calc(50%+0.5rem)] size-2.5 rounded-full border-2 border-card bg-destructive"
                  />
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
