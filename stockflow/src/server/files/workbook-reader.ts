import "server-only";
import { Worker } from "node:worker_threads";
import { logger } from "@/server/logger";
import type { WorkbookCell, WorkbookProblem } from "./workbook";
import type { WorkbookAnswer, WorkbookTask } from "./workbook.worker";

const TIME_LIMIT_MS = 15_000;

type Answer = { rows: WorkbookCell[][] } | { problem: WorkbookProblem | "slow" };

let last: Promise<unknown> = Promise.resolve();

/**
 * Читає книгу Excel в окремому потоці: поки він працює, каса та інші сторінки не чекають. Файли читаються по одному,
 * щоб кілька важких завантажень одразу не забрали всю пам'ять.
 */
export function readWorkbookInThread(data: Buffer): Promise<Answer> {
  const answer = last.then(() => read(data));
  last = answer.catch(() => undefined);
  return answer;
}

function read(data: Buffer): Promise<Answer> {
  return new Promise((resolve) => {
    // Збирач Next.js дописує до workerData власне поле, тому файл передається всередині об'єкта, а не сам собою.
    const workerData: WorkbookTask = { file: data };
    const worker = new Worker(new URL("./workbook.worker.ts", import.meta.url), {
      workerData,
      resourceLimits: { maxOldGenerationSizeMb: 1024 },
    });
    const finish = (answer: Answer): void => {
      clearTimeout(timer);
      resolve(answer);
      void worker.terminate();
    };
    const timer = setTimeout(() => finish({ problem: "slow" }), TIME_LIMIT_MS);
    worker.once("message", (message: WorkbookAnswer) => finish(message));
    worker.once("error", (error) => {
      logger.error("Потік читання Excel зупинився", error);
      finish({ problem: "unreadable" });
    });
    worker.once("exit", () => finish({ problem: "unreadable" }));
  });
}
