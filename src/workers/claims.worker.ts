import { parentPort, workerData } from 'node:worker_threads';
import { processClaimsPayload } from '../services/claimProcessService.js';
import { updateClaimJob } from '../models/jobModel.js';
import { MESSAGES } from '../constants/messages.js';

interface WorkerPayload {
  jobId: string;
  tenantId: string;
  body: unknown;
}

(async () => {
  const payload = workerData as WorkerPayload;
  try {
    await updateClaimJob(payload.jobId, 'running', 0);
    const result = await processClaimsPayload(payload.tenantId, payload.body);
    await updateClaimJob(payload.jobId, 'completed', result.claims.length);
    parentPort?.postMessage({ ok: true, processed: result.claims.length });
  } catch {
    await updateClaimJob(payload.jobId, 'failed', 0, MESSAGES.WORKER_FAILED);
    parentPort?.postMessage({ ok: false });
  }
})();
