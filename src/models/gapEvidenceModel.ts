import type { PoolClient } from 'pg';
import { pool } from '../database.js';
import type { GapStatus, MemberGaps } from '../types.js';

export interface GapEvidence {
  tenant_id: string;
  member_key: string;
  gap_code: string;
  evidence_date: string;
  evidence_source: 'snapshot' | 'claim';
  evidence_received_date: string | null;
  claim_id: string | null;
  status: GapStatus;
}

function mapEvidence(row: Record<string, unknown>): GapEvidence {
  return {
    tenant_id: String(row.tenant_id),
    member_key: String(row.member_key),
    gap_code: String(row.gap_code),
    evidence_date: String(row.evidence_date),
    evidence_source: row.evidence_source as 'snapshot' | 'claim',
    evidence_received_date: row.evidence_received_date ? String(row.evidence_received_date) : null,
    claim_id: row.claim_id ? String(row.claim_id) : null,
    status: (row.status as GapStatus) ?? null,
  };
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
  return result.rowCount ? mapEvidence(result.rows[0]) : null;
}

export async function listOpenGapsForMember(
  tenantId: string,
  memberKey: string,
  client: PoolClient | typeof pool = pool,
): Promise<GapEvidence[]> {
  const result = await client.query(
    `SELECT gap_code, status, evidence_date, claim_id, tenant_id, member_key, evidence_source, evidence_received_date
     FROM member_gap_evidence
     WHERE tenant_id = $1 AND member_key = $2 AND status = 'open'`,
    [tenantId, memberKey],
  );
  return result.rows.map(mapEvidence);
}

export async function listEvidenceForMembers(
  tenantId: string,
  memberKeys: string[],
  client: PoolClient | typeof pool = pool,
): Promise<GapEvidence[]> {
  if (memberKeys.length === 0) {
    return [];
  }
  const result = await client.query(
    `SELECT * FROM member_gap_evidence
     WHERE tenant_id = $1 AND member_key = ANY($2)`,
    [tenantId, memberKeys],
  );
  return result.rows.map(mapEvidence);
}

export async function listEvidenceForMember(
  tenantId: string,
  memberKey: string,
  client: PoolClient | typeof pool = pool,
): Promise<GapEvidence[]> {
  return listEvidenceForMembers(tenantId, [memberKey], client);
}

export function gapsFromEvidence(rows: GapEvidence[], memberKey?: string): MemberGaps {
  const gaps: MemberGaps = {};
  for (const row of rows) {
    if (memberKey && row.member_key !== memberKey) {
      continue;
    }
    gaps[row.gap_code] = row.status;
  }
  return gaps;
}

export async function upsertGapEvidence(
  evidence: GapEvidence,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `INSERT INTO member_gap_evidence (
      tenant_id, member_key, gap_code, evidence_date, evidence_source, evidence_received_date, claim_id, status
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (tenant_id, member_key, gap_code) DO UPDATE SET
      evidence_date = EXCLUDED.evidence_date,
      evidence_source = EXCLUDED.evidence_source,
      evidence_received_date = EXCLUDED.evidence_received_date,
      claim_id = EXCLUDED.claim_id,
      status = EXCLUDED.status,
      updated_at = now()`,
    [
      evidence.tenant_id,
      evidence.member_key,
      evidence.gap_code,
      evidence.evidence_date,
      evidence.evidence_source,
      evidence.evidence_received_date,
      evidence.claim_id,
      evidence.status,
    ],
  );
}

export async function upsertGapEvidenceBatch(
  rows: GapEvidence[],
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  if (rows.length === 0) {
    return;
  }

  const values: unknown[] = [];
  const placeholders = rows.map((evidence, index) => {
    const offset = index * 8;
    values.push(
      evidence.tenant_id,
      evidence.member_key,
      evidence.gap_code,
      evidence.evidence_date,
      evidence.evidence_source,
      evidence.evidence_received_date,
      evidence.claim_id,
      evidence.status,
    );
    return `($${offset + 1},$${offset + 2},$${offset + 3},$${offset + 4},$${offset + 5},$${offset + 6},$${offset + 7},$${offset + 8})`;
  });

  await client.query(
    `INSERT INTO member_gap_evidence (
      tenant_id, member_key, gap_code, evidence_date, evidence_source, evidence_received_date, claim_id, status
    ) VALUES ${placeholders.join(', ')}
    ON CONFLICT (tenant_id, member_key, gap_code) DO UPDATE SET
      evidence_date = EXCLUDED.evidence_date,
      evidence_source = EXCLUDED.evidence_source,
      evidence_received_date = EXCLUDED.evidence_received_date,
      claim_id = EXCLUDED.claim_id,
      status = EXCLUDED.status,
      updated_at = now()`,
    values,
  );
}

export async function countOpenGaps(
  tenantId: string,
  gapCode: string,
  client: PoolClient | typeof pool = pool,
): Promise<number> {
  const result = await client.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM member_gap_evidence
     WHERE tenant_id = $1 AND gap_code = $2 AND status = 'open'`,
    [tenantId, gapCode],
  );
  return Number(result.rows[0]?.count ?? 0);
}
