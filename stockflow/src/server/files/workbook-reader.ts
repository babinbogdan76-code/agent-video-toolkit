import "server-only";
import { Worker } from "node:worker_threads";
import { inTurn } from "@/server/heavy";
import { answerOf } from "./thread";
import type { WorkbookAnswer, WorkbookTask } from "./workbook.worker";

const TIME_LIMIT_MS = 15_000;

/** Читає книгу Excel в окремому потоці: поки він працює, каса та інші сторінки не чекають. */
export function readWorkbookInThread(data: Buffer): Promise<WorkbookAnswer | { problem: "slow" }> {
  return inTurn(async () => {
    // Збирач Next.js дописує до workerData власне поле, тому файл передається всередині об'єкта, а не сам собою.
    const workerData: WorkbookTask = { file: data };
    const worker = new Worker(new URL("./workbook.worker.ts", import.meta.url), {
      workerData,
      // Запас: найважчий дозволений файл потребує менше (див. workbook.ts).
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    const result = await answerOf<WorkbookAnswer>(worker, TIME_LIMIT_MS);
    if ("answer" in result) return result.answer;
    return { problem: result.failure === "slow" ? "slow" : "unreadable" };
  });
}
