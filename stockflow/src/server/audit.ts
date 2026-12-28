import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { RequestContext } from "@/server/auth/context";
import type { Tx } from "@/server/db/tenant";

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Речення для людини: що саме зроблено. */
  summary: string;
  changes?: Prisma.InputJsonValue;
}

/** Запис у незмінний журнал дій у тій самій транзакції, що й сама дія. */
export async function audit(tx: Tx, ctx: RequestContext, entry: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      summary: entry.summary,
      changes: entry.changes,
      ip: ctx.request?.ip,
      userAgent: ctx.request?.userAgent?.slice(0, 300),
    },
    select: { id: true },
  });
}

/** Порівнює два знімки і лишає тільки поля, які справді змінилися. */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Prisma.InputJsonObject | null {
  const changes: Record<string, { before: string | null; after: string | null }> = {};
  const text = (value: unknown): string | null => {
    if (value === null || value === undefined || value === "") return null;
    if (value instanceof Date) return value.toISOString();
    return typeof value === "object" && !("toFixed" in value) ? JSON.stringify(value) : String(value);
  };
  for (const key of Object.keys(after)) {
    const from = text(before[key]);
    const to = text(after[key]);
    if (from !== to && !(isNumeric(from) && isNumeric(to) && Number(from) === Number(to)))
      changes[key] = { before: from, after: to };
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

const isNumeric = (value: string | null): boolean => value !== null && /^-?\d+(\.\d+)?$/.test(value);
