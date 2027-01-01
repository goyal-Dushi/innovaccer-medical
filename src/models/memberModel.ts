import type { PoolClient } from "pg";
import { pool } from "../database.js";
import {
  gapsFromEvidence,
  listEvidenceForMembers,
} from "./gapEvidenceModel.js";
import { getTenantConfig } from "./tenantConfigModel.js";
import type { MemberGaps, MemberRecord, MemberStatus } from "../types.js";

const RISK_ORDER_SQL = `
  CASE risk_level
    WHEN 'Very High' THEN 1
    WHEN 'High' THEN 2
    WHEN 'Moderate' THEN 3
    WHEN 'Low' THEN 4
    ELSE 5
  END
`;

const ENROLLMENT_ORDER_SQL = `
  CASE enrollment_status
    WHEN 'active' THEN 1
    WHEN 'pending' THEN 2
    WHEN 'deceased' THEN 3
    ELSE 4
  END
`;

const STATUS_ORDER_SQL = `
  CASE status
    WHEN 'pending' THEN 1
    ELSE 2
  END
`;

function mapMember(row: Record<string, unknown>): MemberRecord {
  return {
    tenant_id: String(row.tenant_id),
    member_key: String(row.member_key),
    version: Number(row.version ?? 1),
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
    last_contact_at: row.last_contact_at
      ? new Date(String(row.last_contact_at)).toISOString()
      : null,
    snapshot_date: (row.snapshot_date as string | null) ?? null,
    gaps: {},
    status: (row.status as MemberStatus) ?? "complete",
    care_manager: (row.care_manager as string | null) ?? null,
    risk_level: (row.risk_level as string | null) ?? null,
  };
}

async function attachGaps(
  tenantId: string,
  rows: MemberRecord[],
  client: PoolClient | typeof pool = pool,
): Promise<MemberRecord[]> {
  const evidence = await listEvidenceForMembers(
    tenantId,
    rows.map((row) => row.member_key),
    client,
  );
  return rows.map((row) => ({
    ...row,
    gaps: gapsFromEvidence(evidence, row.member_key),
  }));
}

export type MemberVersionPick = "latest" | "all";

function membersByKeysSql(version?: MemberVersionPick): string {
  if (version === "all") {
    return `SELECT * FROM members
     WHERE tenant_id = $1 AND member_key = ANY($2)`;
  }

  if (version === "latest") {
    return `SELECT m.*
     FROM members m
     WHERE m.tenant_id = $1
       AND m.member_key = ANY($2)
       AND m.version = (
         SELECT version
         FROM members
         WHERE tenant_id = m.tenant_id AND member_key = m.member_key
         ORDER BY version DESC
         LIMIT 1
       )`;
  }

  return `SELECT * FROM members
     WHERE tenant_id = $1 AND member_key = ANY($2) AND version = 1`;
}

export async function getMembersByKeys(
  tenantId: string,
  memberKeys: string[],
  options: {
    version?: MemberVersionPick;
    attachEvidence?: boolean;
    client?: PoolClient | typeof pool;
  } = {},
): Promise<MemberRecord[]> {
  if (memberKeys.length === 0) {
    return [];
  }

  const client = options.client ?? pool;
  const result = await client.query(membersByKeysSql(options.version), [
    tenantId,
    memberKeys,
  ]);
  const rows = result.rows.map(mapMember);
  if (options.attachEvidence === false) {
    return rows;
  }
  return attachGaps(tenantId, rows, client);
}

export async function getMember(
  tenantId: string,
  memberKey: string,
  client: PoolClient | typeof pool = pool,
): Promise<MemberRecord | null> {
  const [member] = await getMembersByKeys(tenantId, [memberKey], {
    client,
  });
  return member ?? null;
}

export async function insertMember(
  member: MemberRecord,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `INSERT INTO members (
      tenant_id, member_key, version, name, first_name, last_name, gender, birth_year,
      preferred_language, contact_info, last_contact_outcome, enrollment_status,
      outreach_opt_out, last_contact_at, snapshot_date, status, care_manager, risk_level
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,$18
    )`,
    [
      member.tenant_id,
      member.member_key,
      member.version,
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
      member.status,
      member.care_manager,
      member.risk_level,
    ],
  );
}

export async function insertMembers(
  members: MemberRecord[],
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  if (members.length === 0) {
    return;
  }

  const values: unknown[] = [];
  const placeholders = members.map((member, index) => {
    const offset = index * 18;
    values.push(
      member.tenant_id,
      member.member_key,
      member.version,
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
      member.status,
      member.care_manager,
      member.risk_level,
    );
    return `($${offset + 1},$${offset + 2},$${offset + 3},$${offset + 4},$${offset + 5},$${offset + 6},$${offset + 7},$${offset + 8},$${offset + 9},$${offset + 10}::jsonb,$${offset + 11},$${offset + 12},$${offset + 13},$${offset + 14},$${offset + 15},$${offset + 16},$${offset + 17},$${offset + 18})`;
  });

  await client.query(
    `INSERT INTO members (
      tenant_id, member_key, version, name, first_name, last_name, gender, birth_year,
      preferred_language, contact_info, last_contact_outcome, enrollment_status,
      outreach_opt_out, last_contact_at, snapshot_date, status, care_manager, risk_level
    ) VALUES ${placeholders.join(", ")}`,
    values,
  );
}

export async function updateMembersV1Fields(
  tenantId: string,
  updates: Array<{
    member_key: string;
    preferred_language: string | null;
    contact_info: { phone?: string } | null;
    last_contact_at: string | null;
    last_contact_outcome: string | null;
    care_manager: string | null;
    risk_level: string | null;
    snapshot_date: string | null;
  }>,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  if (updates.length === 0) {
    return;
  }

  await client.query(
    `UPDATE members AS m
     SET preferred_language = v.preferred_language,
         contact_info = v.contact_info::jsonb,
         last_contact_at = v.last_contact_at::timestamptz,
         last_contact_outcome = v.last_contact_outcome,
         care_manager = v.care_manager,
         risk_level = v.risk_level,
         snapshot_date = v.snapshot_date::date,
         updated_at = now()
     FROM unnest(
       $2::text[],
       $3::text[],
       $4::jsonb[],
       $5::timestamptz[],
       $6::text[],
       $7::text[],
       $8::text[],
       $9::date[]
     ) AS v(
       member_key,
       preferred_language,
       contact_info,
       last_contact_at,
       last_contact_outcome,
       care_manager,
       risk_level,
       snapshot_date
     )
     WHERE m.tenant_id = $1 AND m.member_key = v.member_key AND m.version = 1`,
    [
      tenantId,
      updates.map((row) => row.member_key),
      updates.map((row) => row.preferred_language),
      updates.map((row) => JSON.stringify(row.contact_info ?? {})),
      updates.map((row) => row.last_contact_at),
      updates.map((row) => row.last_contact_outcome),
      updates.map((row) => row.care_manager),
      updates.map((row) => row.risk_level),
      updates.map((row) => row.snapshot_date),
    ],
  );
}

export async function updateMembersStatus(
  tenantId: string,
  updates: Array<{ member_key: string; status: MemberStatus }>,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  if (updates.length === 0) {
    return;
  }

  await client.query(
    `UPDATE members AS m
     SET status = v.status, updated_at = now()
     FROM unnest($2::text[], $3::text[]) AS v(member_key, status)
     WHERE m.tenant_id = $1 AND m.member_key = v.member_key`,
    [
      tenantId,
      updates.map((row) => row.member_key),
      updates.map((row) => row.status),
    ],
  );
}

export async function updateMember(
  member: MemberRecord,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `UPDATE members
     SET name = $3,
         first_name = $4,
         last_name = $5,
         gender = $6,
         birth_year = $7,
         preferred_language = $8,
         contact_info = $9::jsonb,
         last_contact_outcome = $10,
         enrollment_status = $11,
         outreach_opt_out = $12,
         last_contact_at = $13,
         snapshot_date = $14,
         status = $15,
         care_manager = $16,
         risk_level = $17,
         updated_at = now()
     WHERE tenant_id = $1 AND member_key = $2 AND version = 1`,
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
      member.status,
      member.care_manager,
      member.risk_level,
    ],
  );
}

export async function updateMemberV1Fields(
  tenantId: string,
  memberKey: string,
  fields: {
    preferred_language?: string;
    phone?: string;
    last_contact_at?: string;
    last_contact_outcome?: string;
    care_manager?: string;
    risk_level?: string;
    snapshot_date?: string;
  },
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  const assignments: string[] = [];
  const values: unknown[] = [tenantId, memberKey];

  const addAssignment = (column: string, value: unknown) => {
    values.push(value);
    assignments.push(`${column} = $${values.length}`);
  };

  if (fields.preferred_language !== undefined) {
    addAssignment("preferred_language", fields.preferred_language);
  }
  if (fields.phone !== undefined) {
    values.push(fields.phone);
    assignments.push(
      `contact_info = jsonb_build_object('phone', $${values.length}::text)`,
    );
  }
  if (fields.last_contact_at !== undefined) {
    addAssignment("last_contact_at", fields.last_contact_at);
  }
  if (fields.last_contact_outcome !== undefined) {
    addAssignment("last_contact_outcome", fields.last_contact_outcome);
  }
  if (fields.care_manager !== undefined) {
    addAssignment("care_manager", fields.care_manager);
  }
  if (fields.risk_level !== undefined) {
    addAssignment("risk_level", fields.risk_level);
  }
  if (fields.snapshot_date !== undefined) {
    addAssignment("snapshot_date", fields.snapshot_date);
  }

  if (assignments.length === 0) {
    return;
  }

  assignments.push("updated_at = now()");
  await client.query(
    `UPDATE members
     SET ${assignments.join(", ")}
     WHERE tenant_id = $1 AND member_key = $2 AND version = 1`,
    values,
  );
}

export async function deleteOtherMemberVersions(
  tenantId: string,
  memberKey: string,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `DELETE FROM members
     WHERE tenant_id = $1 AND member_key = $2 AND version <> 1`,
    [tenantId, memberKey],
  );
}

export async function updateMemberStatus(
  tenantId: string,
  memberKey: string,
  status: MemberStatus,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `UPDATE members
     SET status = $3, updated_at = now()
     WHERE tenant_id = $1 AND member_key = $2`,
    [tenantId, memberKey, status],
  );
}

export async function listMembers(
  tenantId: string,
  limit: number,
  offset: number,
): Promise<{ rows: MemberRecord[]; total: number }> {
  const config = await getTenantConfig(tenantId);
  const result = await pool.query(
    `SELECT * FROM members
     WHERE tenant_id = $1 AND version = 1
     ORDER BY ${STATUS_ORDER_SQL}, ${RISK_ORDER_SQL}, ${ENROLLMENT_ORDER_SQL}, member_key
     LIMIT $2 OFFSET $3`,
    [tenantId, limit, offset],
  );
  return {
    rows: await attachGaps(tenantId, result.rows.map(mapMember)),
    total: config.total_members,
  };
}

export async function listPendingMembers(
  tenantId: string,
  memberKeys?: string[],
): Promise<MemberRecord[]> {
  const params: unknown[] = [tenantId];
  let keyClause = "";
  if (memberKeys) {
    params.push(memberKeys);
    keyClause = `AND member_key = ANY($${params.length})`;
  }

  const result = await pool.query(
    `SELECT * FROM members
     WHERE tenant_id = $1 AND version = 1 AND status = 'pending'
     ${keyClause}
     ORDER BY ${RISK_ORDER_SQL}, ${ENROLLMENT_ORDER_SQL}, member_key`,
    params,
  );
  return attachGaps(tenantId, result.rows.map(mapMember));
}

export async function countOpenGaps(
  tenantId: string,
  gapCode: string,
): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM member_gap_evidence
     WHERE tenant_id = $1 AND gap_code = $2 AND status = 'open'`,
    [tenantId, gapCode],
  );
  return Number(result.rows[0]?.count ?? 0);
}

export function computeMemberStatus(gaps: MemberGaps): MemberStatus {
  return Object.values(gaps).some((value) => value === "open")
    ? "pending"
    : "complete";
}

export { mapMember };
