import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '../database.js';

export async function recordAuditEvent(
  input: {
    claimId: string;
    eventType: string;
    tenantId: string;
    memberKey?: string | null;
    gapCode?: string | null;
    evidenceDate?: string | null;
  },
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `INSERT INTO claim_audit_events (
      id, claim_id, event_type, tenant_id, member_key, gap_code, evidence_date
    ) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (claim_id, event_type) DO NOTHING`,
    [
      randomUUID(),
      input.claimId,
      input.eventType,
      input.tenantId,
      input.memberKey ?? null,
      input.gapCode ?? null,
      input.evidenceDate ?? null,
    ],
  );
}
