import { randomUUID } from 'node:crypto';
import { MESSAGES } from '../constants/messages.js';
import { extractClaimRows, normalizeClaim } from '../normalizers/claimNormalizer.js';
import { findClaimByNaturalKey, insertClaim } from '../models/claimModel.js';
import type { ClaimRecord, RowError } from '../types.js';

export async function ingestClaims(
  tenantId: string,
  body: unknown,
): Promise<{ claims: ClaimRecord[]; errors: RowError[] }> {
  const { sourceId, rows } = extractClaimRows(body);
  const claims: ClaimRecord[] = [];
  const errors: RowError[] = [];

  for (const [index, row] of rows.entries()) {
    const normalized = normalizeClaim(row, sourceId ?? undefined);
    if (!normalized) {
      errors.push({ index, error: MESSAGES.INVALID_CLAIM_ROW });
      continue;
    }

    const existing = await findClaimByNaturalKey(
      tenantId,
      normalized.member_key,
      normalized.source_id,
      normalized.code,
      normalized.service_date,
      normalized.received_date,
    );

    if (existing) {
      claims.push(existing);
      continue;
    }

    const inserted = await insertClaim({
      id: randomUUID(),
      tenant_id: tenantId,
      member_key: normalized.member_key,
      source_id: normalized.source_id,
      code: normalized.code,
      service_date: normalized.service_date,
      received_date: normalized.received_date,
      note: normalized.note,
      status: 'draft',
      processing_status: 'unprocessed',
    });
    claims.push(inserted);
  }

  return { claims, errors };
}
