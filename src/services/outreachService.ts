import { pool } from '../database.js';
import { paginationOffset } from '../utils/pagination.js';
import { mapMember } from '../models/memberModel.js';

export async function listOutreachMembers(input: {
  gap: string;
  tenantId?: string;
  page: number;
  records: number;
}) {
  const offset = paginationOffset(input.page, input.records);
  const params: unknown[] = [input.gap];
  let tenantClause = '';
  if (input.tenantId) {
    params.push(input.tenantId);
    tenantClause = `AND tenant_id = $${params.length}`;
  }

  const where = `
    enrollment_status = 'active'
    AND outreach_opt_out = false
    AND gaps ->> $1 = 'open'
    ${tenantClause}
  `;

  const totalResult = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM members WHERE ${where}`,
    params,
  );

  params.push(input.records, offset);
  const result = await pool.query(
    `SELECT * FROM members
     WHERE ${where}
     ORDER BY
       CASE risk_level
         WHEN 'Very High' THEN 1
         WHEN 'High' THEN 2
         WHEN 'Moderate' THEN 3
         WHEN 'Low' THEN 4
         ELSE 5
       END,
       member_key,
       tenant_id
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return {
    total: Number(totalResult.rows[0]?.count ?? 0),
    rows: result.rows.map((row) => {
      const member = mapMember(row);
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
        gaps: member.gaps,
        open_gap: input.gap,
        gap_status: member.gaps[input.gap] ?? null,
      };
    }),
  };
}
