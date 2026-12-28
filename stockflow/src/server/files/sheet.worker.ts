import { parentPort, workerData } from "node:worker_threads";
import writeExcelFile, { type Row } from "write-excel-file/node";

export interface Sheet {
  name: string;
  columns: { header: string; width: number; money: boolean }[];
  rows: (string | number | null)[][];
}

/** Записує один аркуш. Великий експорт триває кілька секунд, тому живе в окремому потоці. */
const { name, columns, rows } = (workerData as { sheet: Sheet }).sheet;
const cell = (value: string | number | null, index: number) => {
  if (value === null) return null;
  if (typeof value === "string") return { value, type: String };
  return { value, type: Number, format: columns[index]!.money ? "#,##0.00" : undefined };
};
const header: Row = columns.map((column) => ({ value: column.header, fontWeight: "bold" as const }));

writeExcelFile([header, ...rows.map((row): Row => row.map(cell))], {
  sheet: name,
  stickyRowsCount: 1,
  columns: columns.map(({ width }) => ({ width })),
})
  .toBuffer()
  .then((file) => parentPort?.postMessage(file));
