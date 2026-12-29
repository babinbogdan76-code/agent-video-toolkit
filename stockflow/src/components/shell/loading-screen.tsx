"use client";

import { usePathname } from "next/navigation";
import { PageHeader } from "@/components/layout/page";
import { HOME, NAV_GROUPS, SELL } from "@/components/shell/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const TITLES = new Map(
  [
    HOME,
    SELL,
    ...NAV_GROUPS.flatMap((group) => group.items),
    { href: "/more", label: "Ще" },
    { href: "/notifications", label: "Сповіщення" },
  ].map((item) => [item.href, item.label]),
);
const LISTS = new Set([
  "/products",
  "/stock",
  "/stock/movements",
  "/sales",
  "/returns",
  "/purchases",
  "/suppliers",
  "/inventory",
  "/expenses",
  "/notifications",
  "/settings/audit",
]);
const WITH_THUMBS = new Set(["/products", "/stock"]);
const WIDTHS = ["w-7/12", "w-5/12", "w-8/12", "w-6/12", "w-7/12", "w-4/12", "w-6/12", "w-5/12"];

const Line = ({ className }: { className?: string }) => <Skeleton className={cn("h-3.5", className)} />;
const Card = ({ className, children }: { className?: string; children: React.ReactNode }) => (
  <div className={cn("min-w-0 rounded-2xl border bg-card p-4", className)}>{children}</div>
);

const ListRows = ({ count, thumb = false }: { count: number; thumb?: boolean }) => (
  <div className="divide-y overflow-hidden rounded-2xl border bg-card">
    {Array.from({ length: count }, (_, index) => (
      <div key={index} className="flex h-16 items-center gap-3 px-4">
        {thumb && <Skeleton className="size-11 shrink-0 rounded-xl" />}
        <div className="grid min-w-0 flex-1 gap-2">
          <Line className={WIDTHS[index % WIDTHS.length]} />
          <Line className="h-3 w-24" />
        </div>
        <Line className="w-16 shrink-0" />
      </div>
    ))}
  </div>
);

const FactLines = ({ count }: { count: number }) => (
  <div className="grid gap-4 py-1">
    {Array.from({ length: count }, (_, index) => (
      <div key={index} className="flex justify-between gap-6">
        <Line className={WIDTHS[index % WIDTHS.length]} />
        <Line className="w-20 shrink-0" />
      </div>
    ))}
  </div>
);

function Dashboard() {
  return (
    <div className="grid gap-5">
      <Card>
        <FactLines count={5} />
      </Card>
      <div className="grid gap-5 xl:grid-cols-2">
        {[0, 1].map((index) => (
          <Card key={index}>
            <Line className="mb-5 w-40" />
            <Skeleton className="h-52" />
          </Card>
        ))}
      </div>
    </div>
  );
}

const Groups = () => (
  <div className="grid items-start gap-5 lg:grid-cols-2 lg:gap-x-8">
    <ListRows count={3} />
    <ListRows count={5} />
  </div>
);

const Document = () => (
  <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
    <ListRows count={4} />
    <Card>
      <FactLines count={5} />
    </Card>
  </div>
);

/**
 * Показується одразу після дотику, поки сервер готує сторінку. Форма повторює майбутній вміст, тому сторінка
 * не стрибає, а коротка затримка не дає заготовці блимати, коли відповідь приходить миттєво.
 */
export function LoadingScreen() {
  const pathname = usePathname();
  const title = TITLES.get(pathname);
  const list = LISTS.has(pathname);
  return (
    <>
      <PageHeader title={title ?? <Line className="h-5 w-44" />}>
        {list && <Skeleton className="h-11 rounded-xl lg:max-w-md" />}
      </PageHeader>
      <div
        data-slot="loading-screen"
        role="status"
        className="animate-in delay-100 duration-200 fade-in-0 fill-mode-backwards"
      >
        <span className="sr-only">Завантаження</span>
        {pathname === "/" || pathname === "/finance" || pathname.startsWith("/reports") ? (
          <Dashboard />
        ) : list || pathname === "/sale" ? (
          <ListRows count={8} thumb={WITH_THUMBS.has(pathname) || pathname === "/sale"} />
        ) : pathname === "/settings" || pathname === "/more" || pathname === "/data" ? (
          <Groups />
        ) : (
          <Document />
        )}
      </div>
    </>
  );
}
