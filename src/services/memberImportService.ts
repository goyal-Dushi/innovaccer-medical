import { pool } from "../database.js";
import { MESSAGES } from "../constants/messages.js";
import {
  extractMemberRows,
  normalizeMember,
} from "../normalizers/memberNormalizer.js";
import {
  computeMemberStatus,
  deleteOtherMemberVersions,
  getLatestMember,
  getMember,
  insertMember,
  updateMember,
  updateMemberStatus,
} from "../models/memberModel.js";
import {
  gapsFromEvidence,
  getGapEvidence,
  listEvidenceForMember,
  upsertGapEvidence,
} from "../models/gapEvidenceModel.js";
import {
  ensureTenantConfig,
  incrementTotalMembers,
  updateTenantGaps,
} from "../models/tenantConfigModel.js";
import {
  compareDateOnly,
  isBlank,
  todayUtcDate,
  toUtcDateOnly,
} from "../utils/dates.js";
import type {
  MemberGaps,
  MemberRecord,
  MemberVersionResult,
  NormalizedMember,
  RowError,
} from "../types.js";

const COMPARE_KEYS = [
  "first_name",
  "last_name",
  "name",
  "gender",
  "birth_year",
  "preferred_language",
  "phone",
  "care_manager",
  "risk_level",
  "open_gaps",
  "last_contact_at",
  "last_contact_outcome",
  "outreach_opt_out",
  "enrollment_status",
] as const;

function openGapsFromRecord(member: MemberRecord): string[] {
  return Object.entries(member.gaps)
    .filter(([, status]) => status === "open")
    .map(([code]) => code)
    .sort();
}

function comparableFromNormalized(
  member: NormalizedMember,
): Record<string, unknown> {
  return {
    first_name: member.first_name,
    last_name: member.last_name,
    name: member.name,
    gender: member.gender,
    birth_year: member.birth_year,
    preferred_language: member.preferred_language,
    phone: member.phone,
    care_manager: member.care_manager,
    risk_level: member.risk_level,
    open_gaps: [...member.open_gaps].sort(),
    last_contact_at: member.last_contact_at,
    last_contact_outcome: member.last_contact_outcome,
    outreach_opt_out: member.outreach_opt_out,
    enrollment_status: member.enrollment_status,
  };
}

function comparableFromStored(member: MemberRecord): Record<string, unknown> {
  return {
    first_name: member.first_name,
    last_name: member.last_name,
    name: member.name,
    gender: member.gender,
    birth_year: member.birth_year,
    preferred_language: member.preferred_language,
    phone: member.contact_info?.phone ?? null,
    care_manager: member.care_manager,
    risk_level: member.risk_level,
    open_gaps: openGapsFromRecord(member),
    last_contact_at: member.last_contact_at,
    last_contact_outcome: member.last_contact_outcome,
    outreach_opt_out: member.outreach_opt_out,
    enrollment_status: member.enrollment_status,
  };
}

function mismatchedKeys(
  incoming: Record<string, unknown>,
  stored: Record<string, unknown>,
): string[] {
  return COMPARE_KEYS.filter(
    (key) =>
      JSON.stringify(incoming[key] ?? null) !==
      JSON.stringify(stored[key] ?? null),
  );
}

function memberFromNormalized(
  tenantId: string,
  normalized: NormalizedMember,
  snapshotDate: string,
  version: number,
): MemberRecord {
  return {
    tenant_id: tenantId,
    member_key: normalized.member_key,
    version,
    first_name: normalized.first_name,
    last_name: normalized.last_name,
    name: normalized.name,
    gender: normalized.gender,
    birth_year: normalized.birth_year,
    preferred_language: normalized.preferred_language,
    contact_info: normalized.phone ? { phone: normalized.phone } : {},
    last_contact_outcome: normalized.last_contact_outcome,
    enrollment_status: normalized.enrollment_status,
    outreach_opt_out: normalized.outreach_opt_out,
    last_contact_at: normalized.last_contact_at,
    snapshot_date: snapshotDate,
    gaps: {},
    status: "complete",
    care_manager: normalized.care_manager,
    risk_level: normalized.risk_level,
  };
}

async function applySnapshotGaps(
  tenantId: string,
  memberKey: string,
  snapshotDate: string,
  incoming: NormalizedMember,
  tenantGaps: string[],
): Promise<MemberGaps> {
  const existingRows = await listEvidenceForMember(tenantId, memberKey);
  const gaps: MemberGaps = gapsFromEvidence(existingRows);
  const catalog = new Set([
    ...tenantGaps,
    ...incoming.open_gaps,
    ...Object.keys(gaps),
  ]);

  for (const gapCode of catalog) {
    const evidence = await getGapEvidence(tenantId, memberKey, gapCode);
    const listedOpen = incoming.open_gaps.includes(gapCode);
    const current = gaps[gapCode] ?? evidence?.status ?? null;

    let authoritative = true;
    if (evidence) {
      const cmp = compareDateOnly(snapshotDate, evidence.evidence_date);
      if (cmp < 0) {
        authoritative = false;
      } else if (
        cmp === 0 &&
        evidence.evidence_source === "claim" &&
        current === "closed"
      ) {
        authoritative = false;
      }
    }

    if (!authoritative) {
      gaps[gapCode] = current;
      continue;
    }

    let nextStatus = current;
    if (listedOpen) {
      nextStatus = "open";
    } else if (current === "closed") {
      nextStatus = "closed";
    } else if (existingRows.length > 0 || current === "open") {
      nextStatus = current === "open" ? null : current;
    } else {
      nextStatus = null;
    }

    gaps[gapCode] = nextStatus;
    await upsertGapEvidence({
      tenant_id: tenantId,
      member_key: memberKey,
      gap_code: gapCode,
      evidence_date: snapshotDate,
      evidence_source: "snapshot",
      evidence_received_date: evidence?.evidence_received_date ?? null,
      claim_id: listedOpen ? null : (evidence?.claim_id ?? null),
      status: nextStatus,
    });
  }

  return gaps;
}

export async function importMembers(
  tenantId: string,
  body: unknown,
  onProgress?: (processed: number) => Promise<void>,
): Promise<{
  imported: number;
  errors: RowError[];
  gaps: string[];
  versions: MemberVersionResult[];
}> {
  const { snapshotDate: rawSnapshot, rows } = extractMemberRows(body);
  const snapshotDate = toUtcDateOnly(rawSnapshot) ?? todayUtcDate();
  const tenantConfig = await ensureTenantConfig(tenantId);

  const seenGaps = new Set<string>(tenantConfig.gaps);
  const errors: RowError[] = [];
  const versions: MemberVersionResult[] = [];
  let imported = 0;

  for (const [index, row] of rows.entries()) {
    const normalized = normalizeMember(row);
    if (!normalized) {
      errors.push({ index, error: MESSAGES.INVALID_MEMBER_ROW });
      continue;
    }

    for (const gap of normalized.open_gaps) {
      seenGaps.add(gap);
    }

    const latest = await getLatestMember(tenantId, normalized.member_key);
    const markProgress = async () => {
      if (onProgress) {
        await onProgress(imported);
      }
    };
    if (!latest) {
      const created = memberFromNormalized(
        tenantId,
        normalized,
        snapshotDate,
        1,
      );
      created.gaps = await applySnapshotGaps(
        tenantId,
        normalized.member_key,
        snapshotDate,
        normalized,
        tenantConfig.gaps,
      );
      created.status = computeMemberStatus(created.gaps);
      await insertMember(created);
      await incrementTotalMembers(tenantId);
      imported += 1;
      versions.push({
        member_key: normalized.member_key,
        version: 1,
        mismatched_keys: [],
      });
      await markProgress();
      continue;
    }

    const mismatches = mismatchedKeys(
      comparableFromNormalized(normalized),
      comparableFromStored(latest),
    );
    if (mismatches.length === 0) {
      imported += 1;
      versions.push({
        member_key: normalized.member_key,
        version: latest.version,
        mismatched_keys: [],
      });
      await markProgress();
      continue;
    }

    const nextVersion = latest.version + 1;
    const created = memberFromNormalized(
      tenantId,
      normalized,
      snapshotDate,
      nextVersion,
    );
    created.gaps = await applySnapshotGaps(
      tenantId,
      normalized.member_key,
      snapshotDate,
      normalized,
      tenantConfig.gaps,
    );
    created.status = computeMemberStatus(created.gaps);
    await insertMember(created);
    await updateMemberStatus(tenantId, normalized.member_key, created.status);
    imported += 1;
    versions.push({
      member_key: normalized.member_key,
      version: nextVersion,
      mismatched_keys: mismatches,
    });
    await markProgress();
  }

  const inMemoryGaps = [...seenGaps].sort();
  const newGaps = inMemoryGaps.filter(
    (gap) => !tenantConfig.gaps.includes(gap),
  );
  if (newGaps.length > 0) {
    await updateTenantGaps(
      tenantId,
      [...new Set([...tenantConfig.gaps, ...inMemoryGaps])].sort(),
    );
  }

  return {
    imported,
    errors,
    gaps: [...new Set([...tenantConfig.gaps, ...inMemoryGaps])].sort(),
    versions,
  };
}

export async function mergeMemberVersion(
  tenantId: string,
  body: unknown,
): Promise<
  | { ok: true; member_key: string; version: number }
  | { ok: false; error: string; status: number }
> {
  const record =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const normalized = normalizeMember(record);
  if (!normalized) {
    return { ok: false, error: MESSAGES.INVALID_PAYLOAD, status: 400 };
  }

  const canonical = await getMember(tenantId, normalized.member_key);
  if (!canonical) {
    return { ok: false, error: MESSAGES.MEMBER_NOT_FOUND, status: 404 };
  }

  const snapshotDate =
    toUtcDateOnly(record.snapshot_date) ??
    canonical.snapshot_date ??
    todayUtcDate();
  const tenantConfig = await ensureTenantConfig(tenantId);
  const merged = memberFromNormalized(tenantId, normalized, snapshotDate, 1);
  merged.gaps = await applySnapshotGaps(
    tenantId,
    normalized.member_key,
    snapshotDate,
    normalized,
    tenantConfig.gaps,
  );
  merged.status = computeMemberStatus(merged.gaps);

  const client = await pool.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await updateMember(merged, client);
    await deleteOtherMemberVersions(tenantId, normalized.member_key, client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  const newGaps = normalized.open_gaps.filter(
    (gap) => !tenantConfig.gaps.includes(gap),
  );
  if (newGaps.length > 0) {
    await updateTenantGaps(
      tenantId,
      [...new Set([...tenantConfig.gaps, ...normalized.open_gaps])].sort(),
    );
  }

  return { ok: true, member_key: normalized.member_key, version: 1 };
}

export function isBlankValue(value: unknown): boolean {
  return isBlank(value);
}
