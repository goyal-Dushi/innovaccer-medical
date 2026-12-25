import type { Worker } from "node:worker_threads";

export function waitForWorker(
  worker: Worker,
  service: "claims" | "members",
): Promise<void> {
  const failed = `${service === "claims" ? "Claim" : "Member"} worker failed`;

  return new Promise((resolve, reject) => {
    worker.once("message", (message: { ok?: boolean }) => {
      if (message?.ok) {
        resolve();
        return;
      }
      reject(new Error(failed));
    });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (code !== 0) {
        reject(new Error(failed));
      }
    });
  });
}
