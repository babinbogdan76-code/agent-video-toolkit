"use client";

import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { POST } from "@/app/api/backups/route";
import { Notice } from "@/components/feedback/notice";
import { Row, Section } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { useOnline } from "@/hooks/use-online";
import { formatBytes, formatRelative } from "@/lib/format";
import type { BackupList } from "@/server/backup/backups";

const REFRESH_MS = 2_000;

const STATUS = {
  RUNNING: {
    icon: LoaderCircle,
    label: "Створюється",
    className: "animate-spin text-muted-foreground motion-reduce:animate-none",
  },
  READY: { icon: CircleCheck, label: "Готова", className: "text-success" },
  FAILED: { icon: CircleAlert, label: "Не створено", className: "text-destructive" },
} as const;

export function Backups({ list: { configured, items, last }, timezone }: { list: BackupList; timezone: string }) {
  const router = useRouter();
  const online = useOnline();
  const running = items[0]?.status === "RUNNING";
  const create = useAction<typeof POST>("POST", "/api/backups", {
    onProblem: ({ code }) => {
      // Саме зараз створюється щоденна копія: показуємо її.
      if (code === "CONFLICT") router.refresh();
      return false;
    },
  });
  useEffect(() => {
    if (!running || !online) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [running, online, router]);

  return (
    <div className="grid gap-5 lg:max-w-3xl">
      {!configured && (
        <Notice kind="warning" title="Копії не створюються">
          Застосунок не підключено до приватного сховища файлів. Його додають у Railway: див. RAILWAY_DEPLOYMENT.md,
          розділ «Сховище файлів».
        </Notice>
      )}
      <Section>
        <p className="text-lg font-semibold" role="status">
          {running
            ? "Створюємо копію…"
            : last
              ? `Остання копія: ${formatRelative(last.startedAt, timezone).toLowerCase()}`
              : "Копій ще немає"}
        </p>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">
          Щодня StockFlow зберігає повну копію бази: товари, склад, чеки, закупівлі, фінанси та користувачів. Доступні
          31 щоденна, 12 щомісячних і 10 ручних копій, далі нова замінює найстарішу.
        </p>
        <Button
          className="mt-4"
          disabled={!configured || running}
          pending={create.pending}
          onClick={() => void create.run()}
        >
          Створити копію зараз
        </Button>
      </Section>

      {items.length > 0 && (
        <Section title="Останні копії" flush>
          <ul className="divide-y">
            {items.map(({ id, status, startedAt, requestedBy, size, error }) => {
              const { icon: Icon, label, className } = STATUS[status];
              return (
                <Row
                  key={id}
                  leading={<Icon aria-hidden className={`size-5 shrink-0 ${className}`} />}
                  title={formatRelative(startedAt, timezone)}
                  subtitle={error ?? (requestedBy ? `На запит: ${requestedBy}` : "Щоденна")}
                  value={size === null ? undefined : formatBytes(size)}
                  detail={label}
                />
              );
            })}
          </ul>
        </Section>
      )}

      <Section title="Відновлення">
        <div className="grid gap-2 text-sm text-pretty">
          <p>
            Дані з копії потрапляють у нову базу, а поточна лишається недоторканою. Це робить той, хто має доступ до
            Railway: покроково в RAILWAY_DEPLOYMENT.md, розділ «Відновлення з копії».
          </p>
          <p>
            Фотографії товарів лежать у тому самому сховищі окремо від бази і в копію не входять. Сеанси не копіюються,
            тому після відновлення всі входять знову.
          </p>
        </div>
      </Section>
    </div>
  );
}
