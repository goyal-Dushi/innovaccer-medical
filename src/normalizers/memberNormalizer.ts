import { isBlank } from "../utils/dates.js";
import type { NormalizedMember } from "../types.js";
import { normalizeMemberV1, normalizeOptOut } from "./memberNormalizerV1.js";
import { normalizeMemberV2 } from "./memberNormalizerV2.js";

export { normalizeOptOut };

function asString(value: unknown): string | null {
  if (isBlank(value)) {
    return null;
  }
  return String(value).trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function isSchemaVersion2(value: unknown): boolean {
  return Number(value) === 2;
}

function isV2Member(record: Record<string, unknown>): boolean {
  if (isSchemaVersion2(record.schema_version)) {
    return true;
  }
  return Boolean(
    asRecord(record.last_contact) ||
    asRecord(record.consent) ||
    asRecord(record.enrollment) ||
    record.risk_tier !== undefined,
  );
}

export function normalizeMember(input: unknown): NormalizedMember | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  const record = input as Record<string, unknown>;
  return isV2Member(record)
    ? normalizeMemberV2(record)
    : normalizeMemberV1(record);
}

export function extractMemberRows(body: unknown): {
  snapshotDate: string | null;
  rows: unknown[];
} {
  if (Array.isArray(body)) {
    return { snapshotDate: null, rows: body };
  }
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const rows = Array.isArray(record.data)
      ? record.data
      : Array.isArray(record.records)
        ? record.records
        : [];
    const snapshotDate = asString(record.snapshot_date);
    return { snapshotDate, rows };
  }
  return { snapshotDate: null, rows: [] };
}
