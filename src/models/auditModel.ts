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

export async function archiveClaim(
  claim: {
    id: string;
    tenant_id: string;
    member_key: string;
    source_id: string;
    code: string;
    service_date: string;
    received_date: string;
    note: string | null;
    status: string;
    processing_status: string;
    golden_member_id: string | null;
  },
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `INSERT INTO claim_history (
      id, tenant_id, member_key, source_id, code, service_date, received_date,
      note, status, processing_status, golden_member_id
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    ON CONFLICT (id) DO NOTHING`,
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
      claim.golden_member_id,
    ],
  );
}
