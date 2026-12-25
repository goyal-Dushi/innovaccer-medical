import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { createClaimJob } from "../models/jobModel.js";
import { waitForWorker } from "../utils/waitForWorker.js";

function workerPath(): string {
  const candidates = [
    path.join(__dirname, "workers", "claims.worker.js"),
    path.join(__dirname, "..", "workers", "claims.worker.js"),
    path.join(__dirname, "..", "workers", "claims.worker.ts"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[2];
}

export async function enqueueClaimJob(
  tenantId: string,
  body: any,
  total: number,
): Promise<string> {
  const jobId = await createClaimJob(tenantId, total);
  const file = workerPath();
  const worker = new Worker(file, {
    workerData: { jobId, tenantId, body },
    execArgv: file.endsWith(".ts") ? ["--import", "tsx"] : undefined,
  });

  if (body?.fromQueue === true) {
    await waitForWorker(worker, "claims");
    return jobId;
  }

  worker.on("error", () => {
    // Job status is persisted by the worker when possible.
  });
  return jobId;
}
