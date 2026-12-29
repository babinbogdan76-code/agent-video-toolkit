import { ChevronDown, ScrollText, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader } from "@/components/layout/page";
import { Filters } from "@/components/list/filters";
import { withParams } from "@/components/list/pagination";
import { SearchField } from "@/components/list/search-field";
import { Button } from "@/components/ui/button";
import { auditDetails } from "@/features/settings/audit-details";
import { formatDay, formatTime, localDate } from "@/lib/format";
import { requirePage } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { type AuditItem, auditListSchema, listAudit } from "@/server/repositories/audit";

export const metadata: Metadata = { title: "Журнал дій" };

const MAX_DETAILS = 40;

export default async function AuditPage({ searchParams }: PageProps<"/settings/audit">) {
  const ctx = await requirePage("audit.view");
  const query = auditListSchema.parse(await searchParams);
  const { timezone } = ctx.settings;
  const { list, users } = await withTenant(ctx.tenantId, async (tx) => ({
    list: await listAudit(tx, query),
    users: await tx.membership.findMany({
      orderBy: { user: { name: "asc" } },
      select: { user: { select: { id: true, name: true } } },
    }),
  }));
  const params = { q: query.q, user: query.user };
  const days = new Map<string, AuditItem[]>();
  for (const item of list.items) {
    const day = localDate(item.createdAt, timezone);
    days.set(day, [...(days.get(day) ?? []), item]);
  }

  return (
    <>
      <PageHeader title="Журнал дій" back={{ href: "/settings", label: "Налаштування" }}>
        <div className="flex gap-2 lg:flex-wrap lg:items-center">
          <SearchField placeholder="Товар, документ, дія" className="lg:max-w-md lg:min-w-72" />
          <Filters
            fields={
              users.length > 1
                ? [
                    {
                      name: "user",
                      label: "Користувач",
                      all: "Усі користувачі",
                      options: users.map(({ user }) => ({ value: user.id, label: user.name })),
                    },
                  ]
                : []
            }
          />
        </div>
      </PageHeader>
      {list.items.length > 0 ? (
        <div className="grid gap-5 lg:max-w-4xl">
          {[...days].map(([day, items]) => (
            <section key={day} className="min-w-0">
              <h2 className="mb-2 px-1 text-sm font-semibold">{formatDay(items[0]!.createdAt, timezone)}</h2>
              <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
                {items.map((item) => (
                  <AuditRow key={item.id} item={item} timezone={timezone} />
                ))}
              </ul>
            </section>
          ))}
          <nav aria-label="Сторінки" className="flex justify-between gap-3">
            {query.before ? (
              <Button asChild variant="secondary">
                <Link href={withParams("/settings/audit", params)}>До найновіших</Link>
              </Button>
            ) : (
              <span />
            )}
            {list.next && (
              <Button asChild variant="secondary">
                <Link href={withParams("/settings/audit", { ...params, before: list.next })}>Показати раніші</Link>
              </Button>
            )}
          </nav>
        </div>
      ) : query.q || query.user || query.before ? (
        <EmptyState
          icon={SearchX}
          title="Записів не знайдено"
          description="Змініть пошук або оберіть іншого користувача."
        />
      ) : (
        <EmptyState icon={ScrollText} title="Журнал порожній" description="Тут буде видно, хто і що змінив." />
      )}
    </>
  );
}

function AuditRow({ item, timezone }: { item: AuditItem; timezone: string }) {
  const details = auditDetails(item.changes, timezone);
  const heading = (
    <span className="min-w-0 flex-1">
      <span className="block text-sm break-words">{item.summary}</span>
      <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
        {formatTime(item.createdAt, timezone)}, {item.user?.name ?? "система"}
      </span>
    </span>
  );
  if (details.length === 0) return <li className="flex px-4 py-3">{heading}</li>;
  return (
    <li>
      <details className="group">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/60 focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden">
          {heading}
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          />
        </summary>
        <dl className="grid grid-cols-1 gap-1.5 border-t bg-secondary/40 px-4 py-3 text-xs">
          {details.slice(0, MAX_DETAILS).map((detail, index) => (
            <div key={index} className="flex flex-wrap gap-x-1.5">
              <dt className="text-muted-foreground">
                {detail.subject && <span className="font-medium text-foreground">{detail.subject}: </span>}
                {detail.label}
                {detail.after !== undefined && ":"}
              </dt>
              {detail.after !== undefined && (
                <dd className="min-w-0 break-words">
                  {detail.before !== undefined && <s className="text-muted-foreground">{detail.before}</s>}{" "}
                  <span className="font-medium">{detail.after}</span>
                </dd>
              )}
            </div>
          ))}
          {details.length > MAX_DETAILS && (
            <p className="text-muted-foreground">І ще змін: {details.length - MAX_DETAILS}</p>
          )}
        </dl>
      </details>
    </li>
  );
}
