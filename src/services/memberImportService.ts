import { pool } from "../database.js";
import { MESSAGES } from "../constants/messages.js";
import {
  extractMemberRows,
  normalizeMember,
} from "../normalizers/memberNormalizer.js";
import {
  computeMemberStatus,
  getMember,
  upsertMember,
} from "../models/memberModel.js";
import {
  getGapEvidence,
  upsertGapEvidence,
} from "../models/gapEvidenceModel.js";
import {
  ensureTenantConfig,
  getTenantConfig,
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
  NormalizedMember,
  RowError,
} from "../types.js";

function preferExisting<T>(incoming: T | null, existing: T | null): T | null {
  if (
    incoming === null ||
    incoming === undefined ||
    (typeof incoming === "string" && incoming.trim() === "")
  ) {
    return existing;
  }
  return incoming;
}

function mergeContact(
  incomingPhone: string | null,
  existing: MemberRecord["contact_info"],
): MemberRecord["contact_info"] {
  const phone = preferExisting(incomingPhone, existing?.phone ?? null);
  return phone ? { phone } : (existing ?? {});
}

async function mergeGaps(
  tenantId: string,
  memberKey: string,
  snapshotDate: string,
  incoming: NormalizedMember,
  existing: MemberRecord | null,
  tenantGaps: string[],
): Promise<MemberGaps> {
  const gaps: MemberGaps = { ...(existing?.gaps ?? {}) };
  const catalog = new Set([
    ...tenantGaps,
    ...incoming.open_gaps,
    ...Object.keys(gaps),
  ]);

  for (const gapCode of catalog) {
    const evidence = await getGapEvidence(tenantId, memberKey, gapCode);
    const listedOpen = incoming.open_gaps.includes(gapCode);
    const current = gaps[gapCode] ?? null;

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
      if (!(gapCode in gaps)) {
        gaps[gapCode] = current;
      }
      continue;
    }

    if (listedOpen) {
      gaps[gapCode] = "open";
      await upsertGapEvidence({
        tenant_id: tenantId,
        member_key: memberKey,
        gap_code: gapCode,
        evidence_date: snapshotDate,
        evidence_source: "snapshot",
        evidence_received_date: null,
        claim_id: null,
      });
    } else if (current === "closed") {
      gaps[gapCode] = "closed";
    } else if (existing) {
      gaps[gapCode] = current === "open" ? null : current;
    } else {
      gaps[gapCode] = null;
    }
  }

  return gaps;
}

export async function importMembers(
  tenantId: string,
  body: unknown,
): Promise<{ imported: number; errors: RowError[]; gaps: string[] }> {
  const { snapshotDate: rawSnapshot, rows } = extractMemberRows(body);
  const snapshotDate = toUtcDateOnly(rawSnapshot) ?? todayUtcDate();
  const tenantConfig = await ensureTenantConfig(tenantId);

  const seenGaps = new Set<string>(tenantConfig.gaps);
  const errors: RowError[] = [];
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

    const existing = await getMember(tenantId, normalized.member_key);
    const incomingSnapshotNewerOrEqual =
      !existing?.snapshot_date ||
      compareDateOnly(snapshotDate, existing.snapshot_date) >= 0;

    const merged: MemberRecord = {
      tenant_id: tenantId,
      member_key: normalized.member_key,
      first_name: incomingSnapshotNewerOrEqual
        ? preferExisting(normalized.first_name, existing?.first_name ?? null)
        : (existing?.first_name ?? normalized.first_name),
      last_name: incomingSnapshotNewerOrEqual
        ? preferExisting(normalized.last_name, existing?.last_name ?? null)
        : (existing?.last_name ?? normalized.last_name),
      name: incomingSnapshotNewerOrEqual
        ? preferExisting(normalized.name, existing?.name ?? null)
        : (existing?.name ?? normalized.name),
      gender: incomingSnapshotNewerOrEqual
        ? preferExisting(normalized.gender, existing?.gender ?? null)
        : (existing?.gender ?? normalized.gender),
      birth_year: incomingSnapshotNewerOrEqual
        ? (normalized.birth_year ?? existing?.birth_year ?? null)
        : (existing?.birth_year ?? normalized.birth_year),
      preferred_language: preferExisting(
        normalized.preferred_language,
        existing?.preferred_language ?? null,
      ),
      contact_info: mergeContact(
        normalized.phone,
        existing?.contact_info ?? null,
      ),
      last_contact_outcome: incomingSnapshotNewerOrEqual
        ? preferExisting(
            normalized.last_contact_outcome,
            existing?.last_contact_outcome ?? null,
          )
        : (existing?.last_contact_outcome ?? normalized.last_contact_outcome),
      enrollment_status: incomingSnapshotNewerOrEqual
        ? preferExisting(
            normalized.enrollment_status,
            existing?.enrollment_status ?? null,
          )
        : (existing?.enrollment_status ?? normalized.enrollment_status),
      outreach_opt_out:
        normalized.outreach_opt_out === null
          ? (existing?.outreach_opt_out ?? null)
          : incomingSnapshotNewerOrEqual
            ? normalized.outreach_opt_out
            : (existing?.outreach_opt_out ?? normalized.outreach_opt_out),
      last_contact_at: incomingSnapshotNewerOrEqual
        ? preferExisting(
            normalized.last_contact_at,
            existing?.last_contact_at ?? null,
          )
        : (existing?.last_contact_at ?? normalized.last_contact_at),
      snapshot_date: incomingSnapshotNewerOrEqual
        ? snapshotDate
        : (existing?.snapshot_date ?? snapshotDate),
      gaps: {},
      status: "complete",
      care_manager: incomingSnapshotNewerOrEqual
        ? preferExisting(
            normalized.care_manager,
            existing?.care_manager ?? null,
          )
        : (existing?.care_manager ?? normalized.care_manager),
      risk_level: incomingSnapshotNewerOrEqual
        ? preferExisting(normalized.risk_level, existing?.risk_level ?? null)
        : (existing?.risk_level ?? normalized.risk_level),
    };

    merged.gaps = await mergeGaps(
      tenantId,
      normalized.member_key,
      snapshotDate,
      normalized,
      existing,
      tenantConfig.gaps,
    );
    merged.status = computeMemberStatus(merged.gaps);

    await upsertMember(merged);
    imported += 1;
  }

  const inMemoryGaps = [...seenGaps].sort();
  const fetched = await getTenantConfig(tenantId);
  const newGaps = inMemoryGaps.filter((gap) => !fetched.gaps.includes(gap));
  if (newGaps.length > 0) {
    await updateTenantGaps(
      tenantId,
      [...new Set([...fetched.gaps, ...inMemoryGaps])].sort(),
    );
  }

  return {
    imported,
    errors,
    gaps: (await getTenantConfig(tenantId)).gaps,
  };
}

export async function importMembersInTransaction(
  tenantId: string,
  body: unknown,
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await importMembers(tenantId, body);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function isBlankValue(value: unknown): boolean {
  return isBlank(value);
}
