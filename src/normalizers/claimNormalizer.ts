import { isBlank, toUtcDateOnly } from '../utils/dates.js';
import type { NormalizedClaim } from '../types.js';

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

export function normalizeClaim(input: unknown, fallbackSourceId?: string): NormalizedClaim | null {
  if (!input || typeof input !== 'object') {
    return null;
  }

  const record = input as Record<string, unknown>;
  const memberKey = asString(pick(record, ['member_key', 'patient_id', 'memberId', 'member_id']));
  const code = asString(pick(record, ['code', 'gap_code', 'gapCode']));
  const serviceDate = toUtcDateOnly(pick(record, ['service_date', 'serviceDate']));
  const receivedDate = toUtcDateOnly(pick(record, ['received_date', 'receivedDate']));

  if (!memberKey || !code || !serviceDate || !receivedDate) {
    return null;
  }

  const sourceId =
    asString(pick(record, ['source_id', 'sourceId', 'source'])) ??
    asString(fallbackSourceId) ??
    'anonymous';

  return {
    member_key: memberKey,
    source_id: sourceId,
    code,
    service_date: serviceDate,
    received_date: receivedDate,
    note: asString(pick(record, ['note'])),
  };
}

export function extractClaimRows(body: unknown): { sourceId: string | null; rows: unknown[] } {
  if (Array.isArray(body)) {
    return { sourceId: null, rows: body };
  }
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    return {
      sourceId: asString(record.source_id ?? record.source),
      rows: Array.isArray(record.data) ? record.data : [],
    };
  }
  return { sourceId: null, rows: [] };
}
