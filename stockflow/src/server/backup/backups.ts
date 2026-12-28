import "server-only";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type BackupStatus, Prisma } from "@/generated/prisma/client";
import { formatDate } from "@/lib/format";
import { json } from "@/server/api/json";
import { audit } from "@/server/audit";
import type { RequestContext } from "@/server/auth/context";
import { createDump } from "@/server/backup/dump";
import { BackupError } from "@/server/backup/tools";
import { db } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import { env, isStorageConfigured } from "@/server/env";
import { AppError, conflict } from "@/server/errors";
import { logger } from "@/server/logger";
import { notify } from "@/server/services/notifications";
import { putFile, putObject } from "@/server/storage/s3";

/** Якщо копія не завершилася за цей час, її перервав перезапуск сервера. */
const INTERRUPTED_AFTER_MS = 30 * 60_000;
const RETRY_AFTER_MS = 60 * 60_000;
const MANUAL_SLOTS = 10;
const HISTORY = 20;

const firstTenant = () =>
  db().organization.findFirst({ orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } });

/** Копія містить дані всіх організацій установки, тому нею керує лише власник найпершої з них. */
export async function canManageBackups(ctx: RequestContext): Promise<boolean> {
  return ctx.roleKey === "OWNER" && (await firstTenant())?.id === ctx.tenantId;
}

async function assertCanManage(ctx: RequestContext): Promise<void> {
  if (!(await canManageBackups(ctx))) throw new AppError("FORBIDDEN", "Резервними копіями керує власник організації.");
}

export async function listBackups(ctx: RequestContext) {
  await assertCanManage(ctx);
  const [rows, last] = await Promise.all([
    db().backup.findMany({
      orderBy: { startedAt: "desc" },
      take: HISTORY,
      include: { requester: { select: { name: true } } },
    }),
    db().backup.findFirst({ where: { status: "READY" }, orderBy: { startedAt: "desc" }, select: { startedAt: true } }),
  ]);
  const items = rows.map((row) => ({
    id: row.id,
    status: (row.status === "RUNNING" && isInterrupted(row.startedAt) ? "FAILED" : row.status) satisfies BackupStatus,
    requestedBy: row.requester?.name ?? null,
    size: row.sizeBytes === null ? null : Number(row.sizeBytes),
    error: row.error,
    startedAt: row.startedAt,
  }));
  return json({ configured: isStorageConfigured(), items, last });
}
export type BackupList = Awaited<ReturnType<typeof listBackups>>;

const isInterrupted = (startedAt: Date): boolean => startedAt.getTime() < Date.now() - INTERRUPTED_AFTER_MS;

/** Займає єдине місце для копії, що створюється. Повертає null, якщо копіювання вже триває. */
async function claim(storageKey: string, requestedBy: string | null): Promise<string | null> {
  await db().backup.updateMany({
    where: { status: "RUNNING", startedAt: { lt: new Date(Date.now() - INTERRUPTED_AFTER_MS) } },
    data: { status: "FAILED", error: "Копіювання перервав перезапуск сервера.", finishedAt: new Date() },
  });
  try {
    return (await db().backup.create({ data: { storageKey, requestedBy }, select: { id: true } })).id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  }
}

/** Реєструє ручну копію. Саму роботу маршрут виконує після відповіді, тому телефон може втратити зв'язок. */
export async function requestBackup(ctx: RequestContext): Promise<string> {
  await assertCanManage(ctx);
  if (!isStorageConfigured()) throw new AppError("NOT_CONFIGURED", "Сховище для копій ще не підключено.");
  const made = await db().backup.count({ where: { requestedBy: { not: null } } });
  const id = await claim(`backups/manual/${slot((made % MANUAL_SLOTS) + 1)}`, ctx.userId);
  if (!id) throw conflict("Копія вже створюється. Зачекайте, доки вона завершиться.");
  await withTenant(ctx.tenantId, (tx) =>
    audit(tx, ctx, {
      action: "backup.create",
      entityType: "backup",
      entityId: id,
      summary: "Запущено створення резервної копії",
    }),
  );
  return id;
}

const putJson = (key: string, value: object): Promise<void> =>
  putObject(`${key}.json`, Buffer.from(JSON.stringify(value)), "application/json", "no-store");
const slot = (value: number): string => String(value).padStart(2, "0");
const monthStart = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/**
 * Щоденна копія без окремого планувальника: її запускає перше за добу звернення користувача. Якщо до застосунку
 * ніхто не звертався, дані не змінилися. Невдалу спробу повторює звернення через годину.
 */
export async function dailyBackup(now: Date = new Date()): Promise<void> {
  if (!isStorageConfigured()) return;
  const day = now.toISOString().slice(0, 10);
  const last = await db().backup.findFirst({
    where: { requestedBy: null, startedAt: { gte: new Date(day) } },
    orderBy: { startedAt: "desc" },
  });
  if (last && (last.status !== "FAILED" || last.startedAt.getTime() > now.getTime() - RETRY_AFTER_MS)) return;
  const id = await claim(`backups/daily/${day.slice(8)}`, null);
  if (id) await createBackup(id);
}

/** Створює копію, кладе її у сховище разом з описом і записує результат у журнал. */
export async function createBackup(id: string): Promise<void> {
  const { storageKey, requestedBy, startedAt } = await db().backup.findUniqueOrThrow({ where: { id } });
  const directory = await mkdtemp(path.join(tmpdir(), "stockflow-backup-"));
  try {
    const file = path.join(directory, "stockflow.dump");
    const manifest = await createDump(env().MIGRATION_DATABASE_URL ?? env().DATABASE_URL, file);
    const keys = [storageKey];
    // Перша вдала щоденна копія місяця зберігається ще й на рік.
    if (
      !requestedBy &&
      !(await db().backup.findFirst({
        where: { requestedBy: null, status: "READY", startedAt: { gte: monthStart(startedAt) } },
        select: { id: true },
      }))
    ) {
      keys.push(`backups/monthly/${slot(startedAt.getUTCMonth() + 1)}`);
    }
    for (const key of keys) {
      await putFile(`${key}.dump`, file, "application/octet-stream");
      await putJson(key, manifest);
    }
    await putJson("backups/latest", { key: storageKey, createdAt: manifest.createdAt });
    await db().backup.update({
      where: { id },
      data: { status: "READY", sizeBytes: manifest.size, finishedAt: new Date() },
    });
    logger.info("Резервну копію створено", { bytes: manifest.size, postgres: manifest.postgres });
  } catch (error) {
    logger.error("Резервну копію не створено", error);
    const reason =
      error instanceof BackupError || error instanceof AppError
        ? error.message
        : "Технічні подробиці записано в журнал сервера.";
    await db().backup.update({ where: { id }, data: { status: "FAILED", error: reason, finishedAt: new Date() } });
    await reportFailure(reason, startedAt);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function reportFailure(reason: string, startedAt: Date): Promise<void> {
  const tenant = await firstTenant();
  if (!tenant) return;
  await withTenant(tenant.id, (tx) =>
    notify(tx, { tenantId: tenant.id }, [
      {
        type: "SYSTEM",
        severity: "CRITICAL",
        title: "Резервну копію не створено",
        body: `${formatDate(startedAt)}. ${reason}`,
        link: "/settings/backups",
        permission: "settings.manage",
        key: `backup:${startedAt.toISOString().slice(0, 10)}`,
      },
    ]),
  );
}
