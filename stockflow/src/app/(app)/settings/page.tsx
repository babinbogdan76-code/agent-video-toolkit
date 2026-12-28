import {
  BadgePercent,
  Bell,
  Building2,
  CircleDollarSign,
  DatabaseBackup,
  type LucideIcon,
  ScrollText,
  ShieldCheck,
  Smartphone,
  UserRound,
  Users,
  Warehouse,
  KeyRound,
} from "lucide-react";
import type { Metadata } from "next";
import { PageHeader, Row, Section } from "@/components/layout/page";
import { ThemeToggle } from "@/components/theme-toggle";
import { formatDay, formatNumber } from "@/lib/format";
import { can, requirePage } from "@/server/auth/context";
import { canManageBackups, listBackups } from "@/server/backup/backups";
import { withTenant } from "@/server/db/tenant";

export const metadata: Metadata = { title: "Налаштування" };

interface Item {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Поточне значення: часто його досить побачити, не відкриваючи сторінку. */
  value?: string;
}

const Group = ({ title, items }: { title: string; items: Item[] }) =>
  items.length > 0 && (
    <Section title={title} flush>
      <ul className="divide-y">
        {items.map(({ href, label, icon: Icon, value }) => (
          <Row
            key={href}
            href={href}
            prefetch
            leading={<Icon aria-hidden className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />}
            title={label}
            detail={value && <span className="max-[359px]:hidden">{value}</span>}
            chevron
          />
        ))}
      </ul>
    </Section>
  );

export default async function SettingsPage() {
  const ctx = await requirePage();
  const manage = can(ctx, "settings.manage");
  const users = can(ctx, "users.manage");
  const state = await withTenant(ctx.tenantId, async (tx) => ({
    warehouses: manage ? await tx.warehouse.count({ where: { archivedAt: null } }) : 0,
    dollar: manage ? await tx.exchangeRate.findFirst({ where: { currency: "USD" }, select: { rate: true } }) : null,
    members: users ? await tx.membership.count({ where: { status: "ACTIVE" } }) : 0,
  }));
  const backups = manage && (await canManageBackups(ctx)) ? await listBackups(ctx) : null;

  return (
    <>
      <PageHeader title="Налаштування" />
      <div className="grid items-start gap-5 lg:grid-cols-2 lg:gap-x-8">
        <div className="grid min-w-0 gap-5">
          <Group
            title="Для вас"
            items={[
              { href: "/settings/profile", label: "Профіль і безпека", icon: UserRound, value: ctx.userName },
              { href: "/settings/install", label: "StockFlow на телефоні", icon: Smartphone },
            ]}
          />
          <Section title="Тема">
            <ThemeToggle />
          </Section>
        </div>
        <div className="grid min-w-0 gap-5">
          {manage && (
            <Group
              title="Облік"
              items={[
                { href: "/settings/organization", label: "Організація", icon: Building2, value: ctx.organizationName },
                {
                  href: "/settings/warehouses",
                  label: "Склади",
                  icon: Warehouse,
                  value: formatNumber(state.warehouses),
                },
                {
                  href: "/settings/rates",
                  label: "Курси валют",
                  icon: CircleDollarSign,
                  value: state.dollar ? `1 $ = ${formatNumber(state.dollar.rate, { max: 4 })} ₴` : "Не вказано",
                },
                {
                  href: "/settings/costing",
                  label: "Метод собівартості",
                  icon: BadgePercent,
                  value: ctx.settings.costingMethod === "FIFO" ? "FIFO" : "Середньозважена",
                },
                { href: "/settings/notifications", label: "Сповіщення", icon: Bell },
              ]}
            />
          )}
          {users && (
            <Group
              title="Доступ"
              items={[
                { href: "/settings/users", label: "Користувачі", icon: Users, value: formatNumber(state.members) },
                { href: "/settings/roles", label: "Ролі та дозволи", icon: KeyRound },
              ]}
            />
          )}
          {(can(ctx, "audit.view") || manage) && (
            <Group
              title="Контроль"
              items={[
                ...(can(ctx, "audit.view") ? [{ href: "/settings/audit", label: "Журнал дій", icon: ScrollText }] : []),
                ...(manage ? [{ href: "/settings/integrity", label: "Перевірка обліку", icon: ShieldCheck }] : []),
                ...(backups
                  ? [
                      {
                        href: "/settings/backups",
                        label: "Резервні копії",
                        icon: DatabaseBackup,
                        value: !backups.configured
                          ? "Не налаштовано"
                          : backups.last
                            ? formatDay(backups.last.startedAt, ctx.settings.timezone)
                            : "Ще немає",
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </div>
      </div>
    </>
  );
}
