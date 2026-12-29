"use client";

import { Bell, Check, LogOut } from "lucide-react";
import Link from "next/link";
import { Section, Row } from "@/components/layout/page";
import { useSession } from "@/components/session";
import { NAV_GROUPS, STOCK, isAllowed } from "@/components/shell/navigation";
import { useSessionActions } from "@/components/shell/session-actions";
import { useUnread } from "@/components/shell/unread";
import { Button } from "@/components/ui/button";

/** Усе, чого немає в нижньому меню. */
export function MoreMenu() {
  const session = useSession();
  const { unread } = useUnread();
  const actions = useSessionActions();
  // Товари, склад і продаж уже є в нижньому меню, повторювати їх тут не треба.
  const inBar = new Set(["/products", isAllowed(STOCK, session.permissions) ? "/stock" : "/sales"]);

  return (
    <div className="grid gap-5 lg:max-w-2xl">
      <Section flush>
        <ul className="divide-y">
          <Row
            href="/settings/profile"
            prefetch
            leading={
              <span
                aria-hidden
                className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary font-semibold"
              >
                {session.userName.slice(0, 1).toUpperCase()}
              </span>
            }
            title={session.userName}
            subtitle={`${session.roleName}, ${session.organizationName}`}
            chevron
          />
          <Row
            href="/notifications"
            prefetch
            leading={<Bell aria-hidden className="mx-2.5 size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />}
            title="Сповіщення"
            value={
              unread > 0 ? (
                <span className="grid h-6 min-w-6 place-items-center rounded-full bg-destructive px-1.5 text-xs text-destructive-foreground">
                  {unread > 99 ? "99+" : unread} <span className="sr-only">непрочитаних</span>
                </span>
              ) : undefined
            }
            chevron
          />
        </ul>
      </Section>

      {NAV_GROUPS.map((group) => {
        const items = group.items.filter((item) => !inBar.has(item.href) && isAllowed(item, session.permissions));
        if (items.length === 0) return null;
        return (
          <Section key={group.title} title={group.title} flush>
            <ul className="divide-y">
              {items.map(({ href, label, icon: Icon, description }) => (
                <Row
                  key={href}
                  href={href}
                  prefetch
                  leading={<Icon aria-hidden className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />}
                  title={label}
                  subtitle={description}
                  chevron
                />
              ))}
            </ul>
          </Section>
        );
      })}

      {session.organizations.length > 1 && (
        <Section title="Організації" flush>
          <ul className="divide-y">
            {session.organizations.map((organization) => {
              const current = organization.id === session.tenantId;
              return (
                <li key={organization.id}>
                  <button
                    type="button"
                    disabled={current || actions.pending}
                    aria-current={current ? "true" : undefined}
                    onClick={() => void actions.activate(organization.id)}
                    className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors enabled:hover:bg-accent/60 enabled:active:bg-accent"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium break-words">{organization.name}</span>
                      <span className="block text-xs text-muted-foreground">{organization.role}</span>
                    </span>
                    {current && <Check aria-label="Відкрито зараз" className="size-5 shrink-0" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" pending={actions.pending} onClick={actions.signOut}>
          <LogOut /> Вийти
        </Button>
        {actions.dialog}
        <Link
          href="/settings/install"
          className="rounded px-1 py-2 text-sm font-medium underline-offset-4 hover:underline"
        >
          Додати на екран телефона
        </Link>
      </div>
    </div>
  );
}
