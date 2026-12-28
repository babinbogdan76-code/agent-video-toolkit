import { parentPort, workerData } from "node:worker_threads";
import { type WorkbookCell, WorkbookError, type WorkbookProblem, readWorkbook } from "./workbook.ts";

export interface WorkbookTask {
  file: Uint8Array;
}
export type WorkbookAnswer = { rows: WorkbookCell[][] } | { problem: WorkbookProblem };

const answer = (message: WorkbookAnswer): void => parentPort?.postMessage(message);

readWorkbook(Buffer.from((workerData as WorkbookTask).file)).then(
  (rows) => answer({ rows }),
  (error: unknown) => answer({ problem: error instanceof WorkbookError ? error.problem : "unreadable" }),
);
