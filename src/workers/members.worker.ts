import { parentPort, workerData } from 'node:worker_threads';
import { importMembers } from '../services/memberImportService.js';
import { updateMemberJob } from '../models/memberJobModel.js';
import { MESSAGES } from '../constants/messages.js';

interface WorkerPayload {
  jobId: string;
  tenantId: string;
  body: unknown;
}

(async () => {
  const payload = workerData as WorkerPayload;
  try {
    await updateMemberJob(payload.jobId, 'running', 0);
    const result = await importMembers(payload.tenantId, payload.body, async (processed) => {
      await updateMemberJob(payload.jobId, 'running', processed);
    });
    await updateMemberJob(payload.jobId, 'completed', result.imported, null, result);
    parentPort?.postMessage({ ok: true, processed: result.imported });
  } catch {
    await updateMemberJob(payload.jobId, 'failed', 0, MESSAGES.MEMBER_WORKER_FAILED);
    parentPort?.postMessage({ ok: false });
  }
})();
