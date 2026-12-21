import type { PoolClient } from 'pg';
import { pool } from '../database.js';
import type { MemberGaps, MemberRecord, MemberStatus } from '../types.js';

function mapMember(row: Record<string, unknown>): MemberRecord {
  return {
    tenant_id: String(row.tenant_id),
    member_key: String(row.member_key),
    name: (row.name as string | null) ?? null,
    first_name: (row.first_name as string | null) ?? null,
    last_name: (row.last_name as string | null) ?? null,
    gender: (row.gender as string | null) ?? null,
    birth_year: (row.birth_year as number | null) ?? null,
    preferred_language: (row.preferred_language as string | null) ?? null,
    contact_info: (row.contact_info as { phone?: string } | null) ?? null,
    last_contact_outcome: (row.last_contact_outcome as string | null) ?? null,
    enrollment_status: (row.enrollment_status as string | null) ?? null,
    outreach_opt_out: (row.outreach_opt_out as boolean | null) ?? null,
    last_contact_at: row.last_contact_at ? new Date(String(row.last_contact_at)).toISOString() : null,
    snapshot_date: (row.snapshot_date as string | null) ?? null,
    gaps: (row.gaps as MemberGaps) ?? {},
    status: (row.status as MemberStatus) ?? 'complete',
    care_manager: (row.care_manager as string | null) ?? null,
    risk_level: (row.risk_level as string | null) ?? null,
  };
}

export async function getMember(
  tenantId: string,
  memberKey: string,
  client: PoolClient | typeof pool = pool,
): Promise<MemberRecord | null> {
  const result = await client.query(
    'SELECT * FROM members WHERE tenant_id = $1 AND member_key = $2',
    [tenantId, memberKey],
  );
  return result.rowCount ? mapMember(result.rows[0]) : null;
}

export async function upsertMember(member: MemberRecord, client: PoolClient | typeof pool = pool): Promise<void> {
  await client.query(
    `INSERT INTO members (
      tenant_id, member_key, name, first_name, last_name, gender, birth_year,
      preferred_language, contact_info, last_contact_outcome, enrollment_status,
      outreach_opt_out, last_contact_at, snapshot_date, gaps, status, care_manager, risk_level
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18
    )
    ON CONFLICT (tenant_id, member_key) DO UPDATE SET
      name = EXCLUDED.name,
      first_name = EXCLUDED.first_name,
      last_name = EXCLUDED.last_name,
      gender = EXCLUDED.gender,
      birth_year = EXCLUDED.birth_year,
      preferred_language = EXCLUDED.preferred_language,
      contact_info = EXCLUDED.contact_info,
      last_contact_outcome = EXCLUDED.last_contact_outcome,
      enrollment_status = EXCLUDED.enrollment_status,
      outreach_opt_out = EXCLUDED.outreach_opt_out,
      last_contact_at = EXCLUDED.last_contact_at,
      snapshot_date = EXCLUDED.snapshot_date,
      gaps = EXCLUDED.gaps,
      status = EXCLUDED.status,
      care_manager = EXCLUDED.care_manager,
      risk_level = EXCLUDED.risk_level,
      updated_at = now()`,
    [
      member.tenant_id,
      member.member_key,
      member.name,
      member.first_name,
      member.last_name,
      member.gender,
      member.birth_year,
      member.preferred_language,
      JSON.stringify(member.contact_info ?? {}),
      member.last_contact_outcome,
      member.enrollment_status,
      member.outreach_opt_out,
      member.last_contact_at,
      member.snapshot_date,
      JSON.stringify(member.gaps ?? {}),
      member.status,
      member.care_manager,
      member.risk_level,
    ],
  );
}

export async function listMembers(
  tenantId: string,
  limit: number,
  offset: number,
): Promise<{ rows: MemberRecord[]; total: number }> {
  const totalResult = await pool.query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM members WHERE tenant_id = $1',
    [tenantId],
  );
  const result = await pool.query(
    `SELECT * FROM members
     WHERE tenant_id = $1
     ORDER BY member_key
     LIMIT $2 OFFSET $3`,
    [tenantId, limit, offset],
  );
  return {
    rows: result.rows.map(mapMember),
    total: Number(totalResult.rows[0]?.count ?? 0),
  };
}

export async function listPendingMembers(tenantId: string): Promise<MemberRecord[]> {
  const result = await pool.query(
    `SELECT * FROM members
     WHERE tenant_id = $1 AND status = 'pending'
     ORDER BY member_key`,
    [tenantId],
  );
  return result.rows.map(mapMember);
}

export async function countOpenGaps(tenantId: string, gapCode: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM members
     WHERE tenant_id = $1 AND gaps ->> $2 = 'open'`,
    [tenantId, gapCode],
  );
  return Number(result.rows[0]?.count ?? 0);
}

export function computeMemberStatus(gaps: MemberGaps): MemberStatus {
  return Object.values(gaps).some((value) => value === 'open') ? 'pending' : 'complete';
}

export { mapMember };
