import "server-only";
import { z } from "zod";
import { json } from "@/server/api/json";
import type { Tx } from "@/server/db/tenant";

export const auditListSchema = z.object({
  q: z.string().trim().max(100).catch(""),
  user: z.uuid().optional().catch(undefined),
  before: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional()
    .catch(undefined),
});

const PAGE_SIZE = 40;

/** Журнал дій сторінками за номером запису. */
export async function listAudit(tx: Tx, query: z.output<typeof auditListSchema>) {
  const rows = await tx.auditLog.findMany({
    where: {
      ...(query.user ? { userId: query.user } : {}),
      ...(query.before ? { seq: { lt: BigInt(query.before) } } : {}),
      ...(query.q ? { summary: { contains: query.q, mode: "insensitive" as const } } : {}),
    },
    orderBy: { seq: "desc" },
    take: PAGE_SIZE + 1,
    select: {
      id: true,
      seq: true,
      action: true,
      entityType: true,
      entityId: true,
      summary: true,
      changes: true,
      createdAt: true,
      user: { select: { name: true } },
    },
  });
  const page = rows.slice(0, PAGE_SIZE);
  return { items: json(page), next: rows.length > PAGE_SIZE ? String(page.at(-1)!.seq) : null };
}
export type AuditItem = Awaited<ReturnType<typeof listAudit>>["items"][number];
