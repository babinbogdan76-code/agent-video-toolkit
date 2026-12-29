"use client";

import { Check, ChevronsUpDown, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/brand";
import { useSession } from "@/components/session";
import { HOME, NAV_GROUPS, type NavItem, SELL, isActive, isAllowed } from "@/components/shell/navigation";
import { useSessionActions } from "@/components/shell/session-actions";
import { NotificationsBell } from "@/components/shell/unread";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** Бічне меню комп'ютера. */
export function Sidebar() {
  const pathname = usePathname();
  const session = useSession();
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r bg-card lg:flex print:hidden">
      <div className="flex items-center gap-2 px-4 pt-4 pb-3">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg">
          <Logo className="size-8 shrink-0" />
          <span className="min-w-0">
            <span className="line-clamp-2 text-base leading-tight font-display break-words">
              {session.organizationName}
            </span>
            <span className="block text-2xs text-muted-foreground">
              StockFlow<span className="sr-only">, головна</span>
            </span>
          </span>
        </Link>
        <NotificationsBell />
      </div>
      {isAllowed(SELL, session.permissions) && (
        <div className="px-4 pb-3">
          <Button asChild variant="sale" className="w-full">
            <Link href={SELL.href} aria-current={isActive(SELL.href, pathname) ? "page" : undefined}>
              <SELL.icon /> {SELL.label}
            </Link>
          </Button>
        </div>
      )}
      <nav aria-label="Головне меню" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <ul>
          <SidebarLink item={HOME} pathname={pathname} />
        </ul>
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((item) => isAllowed(item, session.permissions));
          if (items.length === 0) return null;
          return (
            <div key={group.title} className="mt-4">
              <h2 className="px-3 pb-1 text-xs text-muted-foreground">{group.title}</h2>
              <ul>
                {items.map((item) => (
                  <SidebarLink key={item.href} item={item} pathname={pathname} />
                ))}
              </ul>
            </div>
          );
        })}
      </nav>
      <AccountMenu />
    </aside>
  );
}

function SidebarLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActive(item.href, pathname);
  const Icon = item.icon;
  return (
    <li>
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex h-9 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:-outline-offset-2",
          active && "bg-secondary font-semibold text-foreground hover:bg-secondary",
        )}
      >
        <Icon className="size-[1.125rem] shrink-0" strokeWidth={active ? 2.25 : 1.75} />
        <span className="truncate">{item.label}</span>
      </Link>
    </li>
  );
}

function AccountMenu() {
  const session = useSession();
  const actions = useSessionActions();
  return (
    <div className="border-t p-2">
      <DropdownMenu>
        <DropdownMenuTrigger className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent focus-visible:-outline-offset-2">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary text-sm font-semibold">
            {session.userName.slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{session.userName}</span>
            <span className="block truncate text-xs text-muted-foreground">{session.roleName}</span>
          </span>
          <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-60">
          <DropdownMenuLabel className="truncate">{session.userEmail}</DropdownMenuLabel>
          <DropdownMenuItem asChild>
            <Link href="/settings/profile">
              <UserRound /> Профіль і безпека
            </Link>
          </DropdownMenuItem>
          {session.organizations.length > 1 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Організації</DropdownMenuLabel>
              {session.organizations.map((organization) => (
                <DropdownMenuItem
                  key={organization.id}
                  disabled={actions.pending || organization.id === session.tenantId}
                  onSelect={() => void actions.activate(organization.id)}
                >
                  <span className="min-w-0 flex-1 truncate">{organization.name}</span>
                  {organization.id === session.tenantId && <Check />}
                </DropdownMenuItem>
              ))}
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={actions.pending} onSelect={actions.signOut}>
            <LogOut /> Вийти
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {actions.dialog}
    </div>
  );
}
