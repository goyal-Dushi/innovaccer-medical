import { randomUUID } from "node:crypto";
import { pool } from "../database.js";

// maintain record of async handled claims (batch record count)
export async function createClaimJob(
  tenantId: string,
  total: number,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO claim_jobs (id, tenant_id, status, total, processed)
     VALUES ($1, $2, 'queued', $3, 0)`,
    [id, tenantId, total],
  );
  return id;
}

export async function updateClaimJob(
  id: string,
  status: string,
  processed: number,
  error?: string | null,
): Promise<void> {
  await pool.query(
    `UPDATE claim_jobs
     SET status = $2, processed = $3, error = $4, updated_at = now()
     WHERE id = $1`,
    [id, status, processed, error ?? null],
  );
}

export async function getClaimJob(id: string) {
  const result = await pool.query("SELECT * FROM claim_jobs WHERE id = $1", [
    id,
  ]);
  return result.rowCount ? result.rows[0] : null;
}
