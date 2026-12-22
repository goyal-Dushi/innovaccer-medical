import type { PoolClient } from 'pg';
import { pool } from '../database.js';
import { getTenantConfig } from './tenantConfigModel.js';
import type { ClaimProcessingStatus, ClaimRecord, ClaimStatus } from '../types.js';

function mapClaim(row: Record<string, unknown>): ClaimRecord {
  return {
    id: String(row.id),
    tenant_id: String(row.tenant_id),
    member_key: String(row.member_key),
    source_id: String(row.source_id),
    code: String(row.code),
    service_date: String(row.service_date),
    received_date: String(row.received_date),
    note: (row.note as string | null) ?? null,
    status: row.status as ClaimStatus,
    processing_status: row.processing_status as ClaimProcessingStatus,
    golden_member_id: (row.golden_member_id as string | null) ?? null,
    linked_at: row.linked_at ? new Date(String(row.linked_at)).toISOString() : null,
    linked_by: (row.linked_by as string | null) ?? null,
    link_verified: Boolean(row.link_verified),
  };
}

export async function findClaimByNaturalKey(
  tenantId: string,
  memberKey: string,
  sourceId: string,
  code: string,
  serviceDate: string,
  receivedDate: string,
  client: PoolClient | typeof pool = pool,
): Promise<ClaimRecord | null> {
  const result = await client.query(
    `SELECT * FROM claims
     WHERE tenant_id = $1 AND member_key = $2 AND source_id = $3
       AND code = $4 AND service_date = $5 AND received_date = $6`,
    [tenantId, memberKey, sourceId, code, serviceDate, receivedDate],
  );
  return result.rowCount ? mapClaim(result.rows[0]) : null;
}

export async function insertClaim(
  claim: Omit<ClaimRecord, 'linked_at' | 'linked_by' | 'golden_member_id' | 'link_verified'> & {
    golden_member_id?: string | null;
    linked_at?: string | null;
    linked_by?: string | null;
    link_verified?: boolean;
  },
  client: PoolClient | typeof pool = pool,
): Promise<ClaimRecord> {
  const result = await client.query(
    `INSERT INTO claims (
      id, tenant_id, member_key, source_id, code, service_date, received_date, note,
      status, processing_status, golden_member_id, linked_at, linked_by, link_verified
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    ON CONFLICT (tenant_id, member_key, source_id, code, service_date, received_date)
    DO UPDATE SET updated_at = claims.updated_at
    RETURNING *`,
    [
      claim.id,
      claim.tenant_id,
      claim.member_key,
      claim.source_id,
      claim.code,
      claim.service_date,
      claim.received_date,
      claim.note,
      claim.status,
      claim.processing_status,
      claim.golden_member_id ?? null,
      claim.linked_at ?? null,
      claim.linked_by ?? null,
      claim.link_verified ?? false,
    ],
  );
  return mapClaim(result.rows[0]);
}

export async function getClaimById(
  tenantId: string,
  claimId: string,
  client: PoolClient | typeof pool = pool,
): Promise<ClaimRecord | null> {
  const result = await client.query(
    'SELECT * FROM claims WHERE tenant_id = $1 AND id = $2',
    [tenantId, claimId],
  );
  return result.rowCount ? mapClaim(result.rows[0]) : null;
}

export async function listClaims(tenantId: string): Promise<ClaimRecord[]> {
  const result = await pool.query(
    'SELECT * FROM claims WHERE tenant_id = $1 ORDER BY received_date, id',
    [tenantId],
  );
  return result.rows.map(mapClaim);
}

export async function listClaimsForMembers(
  tenantId: string,
  memberKeys: string[],
): Promise<ClaimRecord[]> {
  if (memberKeys.length === 0) {
    return [];
  }
  const result = await pool.query(
    `SELECT * FROM claims
     WHERE tenant_id = $1 AND (member_key = ANY($2) OR golden_member_id = ANY($2))
     ORDER BY received_date, id`,
    [tenantId, memberKeys],
  );
  return result.rows.map(mapClaim);
}

export async function listDraftClaims(
  tenantId: string,
  limit: number,
  offset: number,
): Promise<{ rows: ClaimRecord[]; total: number }> {
  const config = await getTenantConfig(tenantId);
  const result = await pool.query(
    `SELECT * FROM claims
     WHERE tenant_id = $1 AND status = 'draft'
     ORDER BY received_date, id
     LIMIT $2 OFFSET $3`,
    [tenantId, limit, offset],
  );
  return {
    rows: result.rows.map(mapClaim),
    total: config.draft_claims,
  };
}

export async function updateClaimLink(
  tenantId: string,
  claimId: string,
  goldenMemberId: string,
  linkedBy: string,
  client: PoolClient | typeof pool = pool,
): Promise<ClaimRecord> {
  const result = await client.query(
    `UPDATE claims
     SET status = 'linked',
         golden_member_id = $3,
         linked_at = COALESCE(linked_at, now()),
         linked_by = $4,
         link_verified = true,
         updated_at = now()
     WHERE tenant_id = $1 AND id = $2
     RETURNING *`,
    [tenantId, claimId, goldenMemberId, linkedBy],
  );
  return mapClaim(result.rows[0]);
}

export async function updateClaimProcessing(
  claimId: string,
  processingStatus: ClaimProcessingStatus,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `UPDATE claims SET processing_status = $2, updated_at = now() WHERE id = $1`,
    [claimId, processingStatus],
  );
}

export { mapClaim };
