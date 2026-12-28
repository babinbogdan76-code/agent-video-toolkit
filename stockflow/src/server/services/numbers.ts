import "server-only";
import type { DocumentType } from "@/generated/prisma/client";
import type { Tx } from "@/server/db/tenant";

const FORMAT: Record<DocumentType, { prefix: string; width: number }> = {
  SALE: { prefix: "Ч-", width: 5 },
  RETURN: { prefix: "ПВ-", width: 5 },
  PURCHASE: { prefix: "З-", width: 5 },
  INVENTORY: { prefix: "ІН-", width: 4 },
  PRODUCT: { prefix: "SF-", width: 5 },
};

/**
 * Наступні номери документа. Лічильник блокується до кінця транзакції, тому номери йдуть без пропусків і повторів.
 * Викликати якнайпізніше: поки номер зайнятий, інші чеки цієї організації чекають.
 */
export async function nextNumbers(tx: Tx, tenantId: string, type: DocumentType, count = 1): Promise<string[]> {
  const rows = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO document_counters AS c (tenant_id, type, last_value)
    VALUES (${tenantId}::uuid, ${type}::"DocumentType", ${count})
    ON CONFLICT (tenant_id, type) DO UPDATE SET last_value = c.last_value + ${count}
    RETURNING last_value`;
  const last = rows[0]!.last_value;
  const { prefix, width } = FORMAT[type];
  return Array.from({ length: count }, (_, i) => `${prefix}${String(last - count + 1 + i).padStart(width, "0")}`);
}

export const nextNumber = async (tx: Tx, tenantId: string, type: DocumentType): Promise<string> =>
  (await nextNumbers(tx, tenantId, type))[0]!;
