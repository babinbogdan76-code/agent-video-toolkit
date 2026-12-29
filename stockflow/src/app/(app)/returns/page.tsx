import { SearchX, Undo2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { EmptyState } from "@/components/feedback/empty-state";
import { PageHeader, Row, Rows } from "@/components/layout/page";
import { Filters } from "@/components/list/filters";
import { Pagination } from "@/components/list/pagination";
import { SearchField } from "@/components/list/search-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dec } from "@/lib/decimal";
import { formatCount, formatMoney, formatQuantity, formatRelative } from "@/lib/format";
import { RETURN_CONDITION_LABELS, RETURN_REASON_LABELS } from "@/lib/labels";
import { resolvePeriod } from "@/lib/period";
import { page } from "@/lib/schemas/common";
import { returnReasons } from "@/lib/schemas/sales";
import { cn, wrapLong } from "@/lib/utils";
import { can, requireAnyPermission } from "@/server/auth/context";
import { withTenant } from "@/server/db/tenant";
import { RETURNS_PAGE_SIZE, type ReturnListItem, listReturns } from "@/server/services/returns";

export const metadata: Metadata = { title: "Повернення" };

const querySchema = z.object({
  q: z.string().trim().max(100).catch(""),
  reason: z.enum(returnReasons).optional().catch(undefined),
  period: z.string().max(20).optional().catch(undefined),
  from: z.string().max(10).optional().catch(undefined),
  to: z.string().max(10).optional().catch(undefined),
  page,
});
const FORMS = ["повернення", "повернення", "повернень"] as const;

const Items = ({ entry }: { entry: ReturnListItem }) => (
  <>
    {(entry.items ?? []).map((item) => (
      <span key={item.name + item.condition} className={cn("block", wrapLong(item.name))}>
        {item.name}: {formatQuantity(item.quantity, item.unit)}, {RETURN_CONDITION_LABELS[item.condition].toLowerCase()}
      </span>
    ))}
  </>
);

export default async function ReturnsPage({ searchParams }: PageProps<"/returns">) {
  const ctx = await requireAnyPermission("returns.create", "sales.viewAll");
  const query = querySchema.parse(await searchParams);
  const { timezone } = ctx.settings;
  const period = query.period ? resolvePeriod(query, timezone) : null;
  const list = await withTenant(ctx.tenantId, (tx) =>
    listReturns(tx, ctx, { ...query, start: period?.start, end: period?.end }),
  );
  const filtered = Boolean(query.q || query.reason || period);
  const showCosts = can(ctx, "costs.view");

  return (
    <>
      <PageHeader title="Повернення">
        <div className="flex gap-2 lg:flex-wrap lg:items-center">
          <SearchField placeholder="Номер або товар" className="lg:max-w-md lg:min-w-72" />
          <Filters
            fields={[
              {
                name: "reason",
                label: "Причина",
                all: "Усі причини",
                options: returnReasons.map((reason) => ({ value: reason, label: RETURN_REASON_LABELS[reason] })),
              },
            ]}
            period={period}
          />
        </div>
      </PageHeader>
      {list.items.length > 0 ? (
        <>
          <p className="mb-2 px-1 text-xs text-muted-foreground">{formatCount(list.total, FORMS)}</p>
          <Rows className="lg:hidden">
            {list.items.map((entry) => (
              <Row
                key={entry.id}
                href={`/sales/${entry.sale_id}`}
                title={`${entry.settlement === "EXCHANGE" ? "Обмін" : "Повернення"} ${entry.number}`}
                subtitle={
                  <>
                    <span className="block tabular-nums">{formatRelative(entry.returned_at, timezone)}</span>
                    <span className="mt-1 block">
                      <Items entry={entry} />
                    </span>
                    <span className="mt-1.5 flex">
                      <Badge>{RETURN_REASON_LABELS[entry.reason]}</Badge>
                    </span>
                  </>
                }
                value={formatMoney(entry.total)}
                detail={
                  entry.loss && !dec(entry.loss).isZero() ? (
                    <span className="font-medium text-destructive">збиток {formatMoney(entry.loss)}</span>
                  ) : undefined
                }
                className="items-start"
              />
            ))}
          </Rows>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <tr>
                  <TableHead>Номер</TableHead>
                  <TableHead>Час</TableHead>
                  <TableHead>Чек</TableHead>
                  <TableHead>Товар</TableHead>
                  <TableHead>Причина</TableHead>
                  <TableHead from="wide">Розрахунок</TableHead>
                  <TableHead from="wide">Оформлено</TableHead>
                  {showCosts && (
                    <TableHead numeric from="medium">
                      Збиток
                    </TableHead>
                  )}
                  <TableHead numeric>Сума</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {list.items.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="font-medium whitespace-nowrap">{entry.number}</TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">
                      {formatRelative(entry.returned_at, timezone)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Link
                        href={`/sales/${entry.sale_id}`}
                        prefetch={false}
                        className="rounded underline decoration-border underline-offset-4 hover:decoration-foreground"
                      >
                        {entry.sale_number}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-sm min-w-36">
                      <Items entry={entry} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {RETURN_REASON_LABELS[entry.reason]}
                      {entry.comment && <span className="block text-xs break-words">{entry.comment}</span>}
                    </TableCell>
                    <TableCell from="wide" className="text-muted-foreground">
                      {entry.settlement === "EXCHANGE" ? "Обмін" : "Гроші"}
                    </TableCell>
                    <TableCell from="wide" className="text-muted-foreground">
                      {entry.user_name}
                    </TableCell>
                    {showCosts && (
                      <TableCell numeric from="medium">
                        {entry.loss && !dec(entry.loss).isZero() ? (
                          <span className="font-medium text-destructive">{formatMoney(entry.loss)}</span>
                        ) : (
                          "–"
                        )}
                      </TableCell>
                    )}
                    <TableCell numeric className="font-semibold">
                      {formatMoney(entry.total)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            pathname="/returns"
            params={{ q: query.q, reason: query.reason, period: query.period, from: query.from, to: query.to }}
            page={query.page}
            pageSize={RETURNS_PAGE_SIZE}
            total={list.total}
          />
        </>
      ) : filtered || query.page > 1 ? (
        <EmptyState
          icon={SearchX}
          title="Повернень не знайдено"
          description="Змініть період, пошук або приберіть причину."
        >
          <Button asChild variant="secondary">
            <Link href="/returns">Показати всі</Link>
          </Button>
        </EmptyState>
      ) : (
        <EmptyState
          icon={Undo2}
          title="Повернень ще не було"
          description="Повернення оформлюють із чека: відкрийте його в історії та натисніть «Повернення»."
        >
          <Button asChild variant="secondary">
            <Link href="/sales">Знайти чек</Link>
          </Button>
        </EmptyState>
      )}
    </>
  );
}
