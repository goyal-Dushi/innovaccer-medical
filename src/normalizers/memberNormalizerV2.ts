import { isBlank, toUtcTimestamp } from "../utils/dates.js";
import type { NormalizedMember } from "../types.js";

function asString(value: unknown): string | null {
  if (isBlank(value)) {
    return null;
  }
  return String(value).trim();
}

function pick(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined) {
      return record[key];
    }
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function openGapsFrom(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((gap) => String(gap).trim()).filter(Boolean)
    : [];
}

function normalizeOptOut(value: unknown): boolean | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "boolean") {
    return value;
  }
  const normalized = String(value).trim().toLowerCase();
  if (normalized === "") {
    return null;
  }
  if (["y", "yes", "true", "1"].includes(normalized)) {
    return true;
  }
  if (["n", "no", "false", "0"].includes(normalized)) {
    return false;
  }
  return null;
}

function normalizeV2OptOut(value: unknown): boolean | null {
  const status = asString(value)?.toLowerCase();
  if (status === "opted_out") {
    return true;
  }
  if (status === "active") {
    return false;
  }
  return normalizeOptOut(value);
}

export function normalizeMemberV2(
  record: Record<string, unknown>,
): NormalizedMember | null {
  const memberKey = asString(
    pick(record, ["member_id", "member_key", "patient_id", "memberId"]),
  );
  if (!memberKey) {
    return null;
  }

  const lastContact = asRecord(record.last_contact);
  const consent = asRecord(record.consent);
  const enrollment = asRecord(record.enrollment);

  return {
    member_key: memberKey,
    first_name: null,
    last_name: null,
    name: null,
    gender: null,
    birth_year: null,
    preferred_language: asString(record.preferred_language),
    phone: asString(record.phone),
    care_manager: asString(record.care_manager),
    risk_level: asString(record.risk_tier),
    open_gaps: openGapsFrom(record.open_gaps),
    last_contact_at: toUtcTimestamp(lastContact?.timestamp),
    last_contact_outcome: asString(lastContact?.outcome),
    outreach_opt_out: normalizeV2OptOut(consent?.outreach_status),
    enrollment_status: asString(enrollment?.status),
    record_updated_at: toUtcTimestamp(record.record_updated_at),
  };
}
