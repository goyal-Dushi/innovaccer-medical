import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { createMemberJob } from '../models/memberJobModel.js';
import { waitForWorker } from '../utils/waitForWorker.js';

function workerPath(): string {
  const candidates = [
    path.join(__dirname, 'workers', 'members.worker.js'),
    path.join(__dirname, '..', 'workers', 'members.worker.js'),
    path.join(__dirname, '..', 'workers', 'members.worker.ts'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[2];
}

export async function enqueueMemberJob(
  tenantId: string,
  body: unknown,
  total: number,
): Promise<string> {
  const jobId = await createMemberJob(tenantId, total);
  const file = workerPath();
  const worker = new Worker(file, {
    workerData: { jobId, tenantId, body },
    execArgv: file.endsWith('.ts') ? ['--import', 'tsx'] : undefined,
  });

  if (
    body &&
    typeof body === 'object' &&
    (body as { fromQueue?: unknown }).fromQueue === true
  ) {
    await waitForWorker(worker, 'members');
    return jobId;
  }

  worker.on('error', () => {
    // Job status is persisted by the worker when possible.
  });
  return jobId;
}
