import "server-only";
import writeExcelFile, { type Row } from "write-excel-file/node";
import { type Numeric, dec } from "@/lib/decimal";
import { formatDateTime, localDate } from "@/lib/format";

export type ExportFormat = "csv" | "xlsx";

export interface Column<T> {
  header: string;
  type?: "text" | "number" | "money" | "date" | "datetime";
  width?: number;
  value: (row: T) => Numeric | Date | string | null | undefined;
}

/**
 * Клітинка, що починається з =, +, - або @, в Excel стає формулою. Назва товару, яку ввів хтось інший,
 * не повинна нічого виконувати на комп'ютері власника, тому такий текст отримує апостроф.
 */
const safeText = (value: string): string => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

const csvCell = (value: string): string => (/[;"\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** CSV для українського Excel: крапка з комою, десяткова кома, UTF-8 з міткою порядку байтів. */
export function toCsv<T>(columns: readonly Column<T>[], rows: readonly T[], timezone: string): Buffer {
  const lines = [columns.map((column) => csvCell(column.header)).join(";")];
  for (const row of rows) {
    lines.push(
      columns
        .map(({ type = "text", value }) => {
          const cell = value(row);
          if (cell === null || cell === undefined || cell === "") return "";
          if (type === "date") return cell instanceof Date || typeof cell === "string" ? isoDay(cell, timezone) : "";
          if (type === "datetime") return csvCell(formatDateTime(cell as Date, timezone));
          if (type === "text") return csvCell(safeText(String(cell)));
          return dec(cell as Numeric)
            .toFixed(type === "money" ? 2 : undefined)
            .replace(".", ",");
        })
        .join(";"),
    );
  }
  return Buffer.from(`\ufeff${lines.join("\r\n")}\r\n`, "utf-8");
}

/** Дата без часу зберігається північчю UTC, а момент часу переводиться в часовий пояс організації. */
const isoDay = (value: Date | string, timezone: string): string => {
  const date = new Date(value);
  return date.getTime() % 86_400_000 === 0 ? date.toISOString().slice(0, 10) : localDate(date, timezone);
};

export async function toXlsx<T>(
  columns: readonly Column<T>[],
  rows: readonly T[],
  timezone: string,
  sheet: string,
): Promise<Buffer> {
  const header: Row = columns.map((column) => ({ value: column.header, fontWeight: "bold" as const }));
  const body = rows.map((row): Row =>
    columns.map(({ type = "text", value }) => {
      const cell = value(row);
      if (cell === null || cell === undefined || cell === "") return null;
      if (type === "text") return { value: String(cell).slice(0, 32_000), type: String };
      if (type === "date") return { value: isoDay(cell as Date, timezone), type: String };
      if (type === "datetime") return { value: formatDateTime(cell as Date, timezone), type: String };
      return {
        value: dec(cell as Numeric).toNumber(),
        type: Number,
        format: type === "money" ? "#,##0.00" : undefined,
      };
    }),
  );
  return writeExcelFile([header, ...body], {
    sheet: sheet.slice(0, 31),
    stickyRowsCount: 1,
    columns: columns.map((column) => ({ width: column.width ?? 16 })),
  }).toBuffer();
}

const MIME: Record<ExportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export function fileResponse(data: Buffer, name: string, format: ExportFormat): Response {
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": MIME[format],
      "content-disposition": `attachment; filename="stockflow.${format}"; filename*=UTF-8''${encodeURIComponent(`${name}.${format}`)}`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
