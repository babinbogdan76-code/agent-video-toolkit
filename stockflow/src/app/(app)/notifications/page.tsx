import { BellOff, ChevronLeft, ChevronRight, Settings2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader } from "@/components/layout/page";
import { withParams } from "@/components/list/pagination";
import { LinkPills } from "@/components/list/pills";
import { Button } from "@/components/ui/button";
import { MarkAllReadButton, NotificationList } from "@/features/notifications/notification-list";
import { page } from "@/lib/schemas/common";
import { can, requirePage } from "@/server/auth/context";
import { listNotifications } from "@/server/services/notifications";

export const metadata: Metadata = { title: "Сповіщення" };

const FILTERS = [
  { key: "all", label: "Усі" },
  { key: "unread", label: "Непрочитані" },
  { key: "active", label: "Проблеми з товаром" },
] as const;
const EMPTY = {
  all: {
    title: "Сповіщень ще не було",
    description: "Тут з'являться товари, що закінчуються, отримані закупівлі та завершені інвентаризації.",
  },
  unread: { title: "Усе прочитано", description: "Нове сповіщення буде видно на дзвінку та в меню «Ще»." },
  active: {
    title: "Проблем із товаром немає",
    description: "Немає товарів, що закінчилися, закінчуються або довго не продаються.",
  },
} as const;

const querySchema = z.object({ page, filter: z.enum(["all", "unread", "active"]).catch("all") });

export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const ctx = await requirePage();
  const query = querySchema.parse(await searchParams);
  const list = await listNotifications(ctx, query.page, query.filter);
  const address = (params: { filter?: string; page?: number }) =>
    withParams("/notifications", {
      filter: params.filter === "all" ? undefined : params.filter,
      page: params.page && params.page > 1 ? params.page : undefined,
    });

  return (
    <>
      <PageHeader
        title="Сповіщення"
        actions={
          <>
            {list.unread > 0 && <MarkAllReadButton />}
            {can(ctx, "settings.manage") && (
              <Button asChild variant="ghost" size="icon">
                <Link href="/settings/notifications" aria-label="Налаштувати сповіщення">
                  <Settings2 />
                </Link>
              </Button>
            )}
          </>
        }
      >
        <LinkPills
          label="Які сповіщення показати"
          items={FILTERS.map(({ key, label }) => ({
            key,
            label,
            href: address({ filter: key }),
            active: query.filter === key,
            count: key === "unread" ? list.unread : undefined,
          }))}
        />
      </PageHeader>
      <div className="lg:max-w-4xl">
        {list.items.length > 0 ? (
          <NotificationList items={list.items} timezone={ctx.settings.timezone} />
        ) : (
          <EmptyState icon={BellOff} {...EMPTY[query.filter]} />
        )}
        {(query.page > 1 || list.hasMore) && (
          <nav aria-label="Сторінки" className="mt-4 flex justify-between gap-3">
            {query.page > 1 ? (
              <Button asChild variant="secondary">
                <Link href={address({ filter: query.filter, page: query.page - 1 })}>
                  <ChevronLeft /> Новіші
                </Link>
              </Button>
            ) : (
              <span />
            )}
            {list.hasMore && (
              <Button asChild variant="secondary">
                <Link href={address({ filter: query.filter, page: query.page + 1 })}>
                  Раніші <ChevronRight />
                </Link>
              </Button>
            )}
          </nav>
        )}
      </div>
    </>
  );
}
