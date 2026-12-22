import { randomUUID } from 'node:crypto';
import { pool } from '../database.js';

export async function createMemberJob(tenantId: string, total: number): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO member_jobs (id, tenant_id, status, total, processed)
     VALUES ($1, $2, 'queued', $3, 0)`,
    [id, tenantId, total],
  );
  return id;
}

export async function updateMemberJob(
  id: string,
  status: string,
  processed: number,
  error?: string | null,
  result?: unknown,
): Promise<void> {
  await pool.query(
    `UPDATE member_jobs
     SET status = $2,
         processed = $3,
         error = $4,
         result = COALESCE($5::jsonb, result),
         updated_at = now()
     WHERE id = $1`,
    [id, status, processed, error ?? null, result === undefined ? null : JSON.stringify(result)],
  );
}

export async function getMemberJob(id: string) {
  const result = await pool.query('SELECT * FROM member_jobs WHERE id = $1', [id]);
  return result.rowCount ? result.rows[0] : null;
}
