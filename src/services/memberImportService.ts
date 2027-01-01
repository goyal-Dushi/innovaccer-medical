import { pool } from "../database.js";
import { MESSAGES } from "../constants/messages.js";
import {
  extractMemberRows,
  normalizeMember,
} from "../normalizers/memberNormalizer.js";
import {
  computeMemberStatus,
  deleteOtherMemberVersions,
  getMember,
  getMembersByKeys,
  insertMembers,
  updateMember,
  updateMembersStatus,
} from "../models/memberModel.js";
import {
  gapsFromEvidence,
  listEvidenceForMember,
  listEvidenceForMembers,
  upsertGapEvidence,
  upsertGapEvidenceBatch,
  type GapEvidence,
} from "../models/gapEvidenceModel.js";
import {
  applyImportTenantConfig,
  ensureTenantConfig,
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

function incomingMemberDate(
  normalized: NormalizedMember,
  snapshotDate: string,
): string | null {
  if (normalized.record_updated_at) {
    return toUtcDateOnly(normalized.record_updated_at);
  }
  return snapshotDate;
}

function isNewerThanStoredSnapshot(
  incomingDate: string | null,
  storedDate: string | null,
): boolean {
  if (!incomingDate) {
    return false;
  }
  if (!storedDate) {
    return true;
  }
  return compareDateOnly(incomingDate, storedDate) > 0;
}

function rememberLatestSnapshot(
  latestSnapshotByKey: Map<string, string>,
  memberKey: string,
  snapshotDate: string | null,
): void {
  const incoming = snapshotDate ? toUtcDateOnly(snapshotDate) : null;
  if (!incoming) {
    return;
  }
  const stored = latestSnapshotByKey.get(memberKey);
  if (!stored || compareDateOnly(incoming, stored) > 0) {
    latestSnapshotByKey.set(memberKey, incoming);
  }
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

function evidenceKey(memberKey: string, gapCode: string): string {
  return `${memberKey}::${gapCode}`;
}

function computeSnapshotGaps(
  tenantId: string,
  memberKey: string,
  snapshotDate: string,
  incoming: NormalizedMember,
  tenantGaps: string[],
  existingRows: GapEvidence[],
): { gaps: MemberGaps; evidenceRows: GapEvidence[] } {
  const gaps: MemberGaps = gapsFromEvidence(existingRows);
  const evidenceByGap = new Map(existingRows.map((row) => [row.gap_code, row]));
  const catalog = new Set([
    ...tenantGaps,
    ...incoming.open_gaps,
    ...Object.keys(gaps),
  ]);
  const evidenceRows: GapEvidence[] = [];

  for (const gapCode of catalog) {
    const evidence = evidenceByGap.get(gapCode);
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
    evidenceRows.push({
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

  return { gaps, evidenceRows };
}

async function applySnapshotGaps(
  tenantId: string,
  memberKey: string,
  snapshotDate: string,
  incoming: NormalizedMember,
  tenantGaps: string[],
): Promise<MemberGaps> {
  const existingRows = await listEvidenceForMember(tenantId, memberKey);
  const computed = computeSnapshotGaps(
    tenantId,
    memberKey,
    snapshotDate,
    incoming,
    tenantGaps,
    existingRows,
  );
  for (const evidence of computed.evidenceRows) {
    await upsertGapEvidence(evidence);
  }
  return computed.gaps;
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
  const normalizedRows: NormalizedMember[] = [];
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
    normalizedRows.push(normalized);
  }

  const memberKeys = [...new Set(normalizedRows.map((row) => row.member_key))];
  const storedMembers = await getMembersByKeys(tenantId, memberKeys, {
    version: "all",
    attachEvidence: false,
  });
  const storedEvidence = await listEvidenceForMembers(tenantId, memberKeys);

  const canonicalByKey = new Map<string, MemberRecord>();
  const latestByKey = new Map<string, MemberRecord>();
  const latestSnapshotByKey = new Map<string, string>();
  for (const member of storedMembers) {
    const canonical = canonicalByKey.get(member.member_key);
    if (!canonical || member.version < canonical.version) {
      canonicalByKey.set(member.member_key, member);
    }
    const latest = latestByKey.get(member.member_key);
    if (!latest || member.version > latest.version) {
      latestByKey.set(member.member_key, member);
    }
    rememberLatestSnapshot(
      latestSnapshotByKey,
      member.member_key,
      member.snapshot_date,
    );
  }

  const evidenceByMember = new Map<string, GapEvidence[]>();
  for (const evidence of storedEvidence) {
    const current = evidenceByMember.get(evidence.member_key) ?? [];
    current.push(evidence);
    evidenceByMember.set(evidence.member_key, current);
  }
  for (const [memberKey, member] of canonicalByKey) {
    member.gaps = gapsFromEvidence(evidenceByMember.get(memberKey) ?? []);
  }
  for (const [memberKey, member] of latestByKey) {
    member.gaps = gapsFromEvidence(evidenceByMember.get(memberKey) ?? []);
  }

  const membersToInsert: MemberRecord[] = [];
  const statusUpdates = new Map<string, MemberRecord["status"]>();
  const gapEvidenceUpserts = new Map<string, GapEvidence>();
  let newMemberCount = 0;

  const rememberEvidence = (rowsToStore: GapEvidence[]) => {
    for (const evidence of rowsToStore) {
      gapEvidenceUpserts.set(
        evidenceKey(evidence.member_key, evidence.gap_code),
        evidence,
      );
    }
    if (rowsToStore.length === 0) {
      return;
    }
    const memberKey = rowsToStore[0].member_key;
    const current = evidenceByMember.get(memberKey) ?? [];
    const next = new Map(current.map((row) => [row.gap_code, row]));
    for (const evidence of rowsToStore) {
      next.set(evidence.gap_code, evidence);
    }
    evidenceByMember.set(memberKey, [...next.values()]);
  };

  for (const normalized of normalizedRows) {
    const canonical = canonicalByKey.get(normalized.member_key);
    const latest = latestByKey.get(normalized.member_key);
    const rowSnapshotDate =
      incomingMemberDate(normalized, snapshotDate) ?? snapshotDate;

    if (!canonical || !latest) {
      const created = memberFromNormalized(
        tenantId,
        normalized,
        rowSnapshotDate,
        1,
      );
      const computed = computeSnapshotGaps(
        tenantId,
        normalized.member_key,
        rowSnapshotDate,
        normalized,
        tenantConfig.gaps,
        evidenceByMember.get(normalized.member_key) ?? [],
      );
      created.gaps = computed.gaps;
      created.status = computeMemberStatus(created.gaps);
      membersToInsert.push(created);
      rememberEvidence(computed.evidenceRows);
      canonicalByKey.set(normalized.member_key, created);
      latestByKey.set(normalized.member_key, created);
      rememberLatestSnapshot(
        latestSnapshotByKey,
        normalized.member_key,
        created.snapshot_date,
      );
      newMemberCount += 1;
      imported += 1;
      versions.push({
        member_key: normalized.member_key,
        version: 1,
        mismatched_keys: [],
      });
      continue;
    }

    const storedDate =
      latestSnapshotByKey.get(normalized.member_key) ??
      (canonical.snapshot_date ? toUtcDateOnly(canonical.snapshot_date) : null);
    if (!isNewerThanStoredSnapshot(rowSnapshotDate, storedDate)) {
      imported += 1;
      versions.push({
        member_key: normalized.member_key,
        version: 1,
        mismatched_keys: [],
      });
      continue;
    }

    const mismatches = mismatchedKeys(
      comparableFromNormalized(normalized),
      comparableFromStored(canonical),
    );
    if (mismatches.length === 0) {
      rememberLatestSnapshot(
        latestSnapshotByKey,
        normalized.member_key,
        rowSnapshotDate,
      );
      imported += 1;
      versions.push({
        member_key: normalized.member_key,
        version: 1,
        mismatched_keys: [],
      });
      continue;
    }

    const nextVersion = latest.version + 1;
    const created = memberFromNormalized(
      tenantId,
      normalized,
      rowSnapshotDate,
      nextVersion,
    );
    const computed = computeSnapshotGaps(
      tenantId,
      normalized.member_key,
      rowSnapshotDate,
      normalized,
      tenantConfig.gaps,
      evidenceByMember.get(normalized.member_key) ?? [],
    );
    created.gaps = computed.gaps;
    created.status = computeMemberStatus(created.gaps);
    membersToInsert.push(created);
    rememberEvidence(computed.evidenceRows);
    latestByKey.set(normalized.member_key, created);
    rememberLatestSnapshot(
      latestSnapshotByKey,
      normalized.member_key,
      created.snapshot_date,
    );
    statusUpdates.set(normalized.member_key, created.status);
    imported += 1;
    versions.push({
      member_key: normalized.member_key,
      version: nextVersion,
      mismatched_keys: mismatches,
    });
  }

  const inMemoryGaps = [...seenGaps].sort();
  const newGaps = inMemoryGaps.filter(
    (gap) => !tenantConfig.gaps.includes(gap),
  );
  const nextTenantGaps =
    newGaps.length > 0
      ? [...new Set([...tenantConfig.gaps, ...inMemoryGaps])].sort()
      : undefined;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await insertMembers(membersToInsert, client);
    await updateMembersStatus(
      tenantId,
      [...statusUpdates.entries()].map(([member_key, status]) => ({
        member_key,
        status,
      })),
      client,
    );
    await upsertGapEvidenceBatch([...gapEvidenceUpserts.values()], client);
    await applyImportTenantConfig(
      tenantId,
      { newMemberCount, gaps: nextTenantGaps },
      client,
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  // if (onProgress) {
  //   await onProgress(imported);
  // }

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
