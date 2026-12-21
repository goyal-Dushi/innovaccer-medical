import type { PoolClient } from 'pg';
import { pool } from '../database.js';

export interface GapEvidence {
  tenant_id: string;
  member_key: string;
  gap_code: string;
  evidence_date: string;
  evidence_source: 'snapshot' | 'claim';
  evidence_received_date: string | null;
  claim_id: string | null;
}

export async function getGapEvidence(
  tenantId: string,
  memberKey: string,
  gapCode: string,
  client: PoolClient | typeof pool = pool,
): Promise<GapEvidence | null> {
  const result = await client.query(
    `SELECT * FROM member_gap_evidence
     WHERE tenant_id = $1 AND member_key = $2 AND gap_code = $3`,
    [tenantId, memberKey, gapCode],
  );
  if (!result.rowCount) {
    return null;
  }
  const row = result.rows[0];
  return {
    tenant_id: row.tenant_id,
    member_key: row.member_key,
    gap_code: row.gap_code,
    evidence_date: String(row.evidence_date),
    evidence_source: row.evidence_source,
    evidence_received_date: row.evidence_received_date ? String(row.evidence_received_date) : null,
    claim_id: row.claim_id ? String(row.claim_id) : null,
  };
}

export async function upsertGapEvidence(
  evidence: GapEvidence,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `INSERT INTO member_gap_evidence (
      tenant_id, member_key, gap_code, evidence_date, evidence_source, evidence_received_date, claim_id
    ) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (tenant_id, member_key, gap_code) DO UPDATE SET
      evidence_date = EXCLUDED.evidence_date,
      evidence_source = EXCLUDED.evidence_source,
      evidence_received_date = EXCLUDED.evidence_received_date,
      claim_id = EXCLUDED.claim_id,
      updated_at = now()`,
    [
      evidence.tenant_id,
      evidence.member_key,
      evidence.gap_code,
      evidence.evidence_date,
      evidence.evidence_source,
      evidence.evidence_received_date,
      evidence.claim_id,
    ],
  );
}
