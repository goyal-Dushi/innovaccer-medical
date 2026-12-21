import { isBlank, toUtcTimestamp } from '../utils/dates.js';
import type { NormalizedMember } from '../types.js';

function asString(value: unknown): string | null {
  if (isBlank(value)) {
    return null;
  }
  return String(value).trim();
}

function asNumber(value: unknown): number | null {
  if (isBlank(value)) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function pick(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined) {
      return record[key];
    }
  }
  return undefined;
}

export function normalizeOptOut(value: unknown): boolean | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  const normalized = String(value).trim().toLowerCase();
  if (normalized === '') {
    return null;
  }
  if (['y', 'yes', 'true', '1'].includes(normalized)) {
    return true;
  }
  if (['n', 'no', 'false', '0'].includes(normalized)) {
    return false;
  }
  return null;
}

export function normalizeMember(input: unknown): NormalizedMember | null {
  if (!input || typeof input !== 'object') {
    return null;
  }

  const record = input as Record<string, unknown>;
  const memberKey = asString(pick(record, ['member_key', 'patient_id', 'memberId', 'member_id']));
  if (!memberKey) {
    return null;
  }

  const firstName = asString(pick(record, ['first_name', 'firstName', 'given_name']));
  const lastName = asString(pick(record, ['last_name', 'lastName', 'family_name']));
  const providedName = asString(pick(record, ['name', 'full_name', 'fullName']));
  const openGapsRaw = pick(record, ['open_gaps', 'openGaps', 'gaps']);
  const openGaps = Array.isArray(openGapsRaw)
    ? openGapsRaw.map((gap) => String(gap).trim()).filter(Boolean)
    : [];

  return {
    member_key: memberKey,
    first_name: firstName,
    last_name: lastName,
    name: providedName ?? ([firstName, lastName].filter(Boolean).join(' ') || null),
    gender: asString(pick(record, ['gender', 'sex'])),
    birth_year: asNumber(pick(record, ['birth_year', 'birthYear', 'year_of_birth'])),
    preferred_language: asString(pick(record, ['preferred_language', 'preferredLanguage', 'language'])),
    phone: asString(pick(record, ['phone', 'contact', 'contact_phone', 'mobile'])),
    care_manager: asString(pick(record, ['care_manager', 'careManager'])),
    risk_level: asString(pick(record, ['risk_level', 'riskLevel'])),
    open_gaps: openGaps,
    last_contact_at: toUtcTimestamp(pick(record, ['last_contact_at', 'lastContactAt', 'last_contact_date'])),
    last_contact_outcome: asString(pick(record, ['last_contact_outcome', 'lastContactOutcome'])),
    outreach_opt_out: normalizeOptOut(pick(record, ['outreach_opt_out', 'outreachOptOut', 'opt_out'])),
    enrollment_status: asString(pick(record, ['enrollment_status', 'enrollmentStatus'])),
  };
}

export function extractMemberRows(body: unknown): { snapshotDate: string | null; rows: unknown[] } {
  if (Array.isArray(body)) {
    return { snapshotDate: null, rows: body };
  }
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    const rows = Array.isArray(record.data) ? record.data : [];
    const snapshotDate = asString(record.snapshot_date);
    return { snapshotDate, rows };
  }
  return { snapshotDate: null, rows: [] };
}
