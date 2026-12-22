import { pool } from '../database.js';
import { paginationOffset } from '../utils/pagination.js';
import { mapMember } from '../models/memberModel.js';
import { gapsFromEvidence, listEvidenceForMembers } from '../models/gapEvidenceModel.js';

export async function listOutreachMembers(input: {
  gap: string;
  tenantId?: string;
  page: number;
  records: number;
}) {
  const offset = paginationOffset(input.page, input.records);
  const params: unknown[] = [input.gap];
  let tenantClause = '';
  let evidenceTenantClause = '';
  if (input.tenantId) {
    params.push(input.tenantId);
    tenantClause = `AND m.tenant_id = $${params.length}`;
    evidenceTenantClause = `AND e.tenant_id = $${params.length}`;
  }

  const where = `
    m.version = 1
    AND m.enrollment_status = 'active'
    AND m.outreach_opt_out = false
    AND EXISTS (
      SELECT 1
      FROM member_gap_evidence e
      WHERE e.member_key = m.member_key
        AND e.tenant_id = m.tenant_id
        AND e.gap_code = $1
        AND e.status = 'open'
        ${evidenceTenantClause}
    )
    ${tenantClause}
  `;

  const totalResult = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM members m WHERE ${where}`,
    params,
  );

  params.push(input.records, offset);
  const result = await pool.query(
    `SELECT m.* FROM members m
     WHERE ${where}
     ORDER BY
       CASE m.risk_level
         WHEN 'Very High' THEN 1
         WHEN 'High' THEN 2
         WHEN 'Moderate' THEN 3
         WHEN 'Low' THEN 4
         ELSE 5
       END,
       m.member_key,
       m.tenant_id
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  const rows = result.rows.map(mapMember);
  const byTenant = new Map<string, string[]>();
  for (const row of rows) {
    const keys = byTenant.get(row.tenant_id) ?? [];
    keys.push(row.member_key);
    byTenant.set(row.tenant_id, keys);
  }

  const evidenceByTenant = new Map<string, Awaited<ReturnType<typeof listEvidenceForMembers>>>();
  for (const [tenantId, memberKeys] of byTenant) {
    evidenceByTenant.set(tenantId, await listEvidenceForMembers(tenantId, memberKeys));
  }

  return {
    total: Number(totalResult.rows[0]?.count ?? 0),
    rows: rows.map((member) => {
      const gaps = gapsFromEvidence(
        evidenceByTenant.get(member.tenant_id) ?? [],
        member.member_key,
      );
      return {
        tenant_id: member.tenant_id,
        member_key: member.member_key,
        name: member.name,
        first_name: member.first_name,
        last_name: member.last_name,
        preferred_language: member.preferred_language,
        care_manager: member.care_manager,
        risk_level: member.risk_level,
        enrollment_status: member.enrollment_status,
        outreach_opt_out: member.outreach_opt_out,
        gaps,
        open_gap: input.gap,
        gap_status: gaps[input.gap] ?? null,
      };
    }),
  };
}
