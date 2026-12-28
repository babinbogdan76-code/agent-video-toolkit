import "server-only";
import type { Worker } from "node:worker_threads";
import { logger } from "@/server/logger";

/** Чекає на єдину відповідь потоку і завершує його. Час обмежено: файл від користувача може виявитися надто важким. */
export function answerOf<T>(
  worker: Worker,
  timeLimitMs: number,
): Promise<{ answer: T } | { failure: "slow" | "stopped" }> {
  return new Promise((resolve) => {
    const finish = (result: { answer: T } | { failure: "slow" | "stopped" }): void => {
      clearTimeout(timer);
      resolve(result);
      void worker.terminate();
    };
    const timer = setTimeout(() => finish({ failure: "slow" }), timeLimitMs);
    worker.once("message", (answer: T) => finish({ answer }));
    worker.once("error", (error) => {
      logger.error("Потік обробки файлу зупинився", error);
      finish({ failure: "stopped" });
    });
    worker.once("exit", () => finish({ failure: "stopped" }));
  });
}
